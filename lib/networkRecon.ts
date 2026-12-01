import dns from 'node:dns/promises';
import type { TLSSocket } from 'node:tls';
import type { Socket } from 'node:net';

export interface SslInfo {
  enabled: boolean;
  protocol: string | null;
  cipher: string | null;
  issuer: string | null;
  issuerCN: string | null;
  subjectCN: string | null;
  validFrom: string | null;
  validTo: string | null;
  daysRemaining: number | null;
  isExpired: boolean;
  sanCount: number;
}

export interface GeoLocationInfo {
  ip: string | null;
  ipVersion: 'IPv4' | 'IPv6' | null;
  connectedIp: string | null;
  city: string | null;
  region: string | null;
  country: string | null;
  countryCode: string | null;
  flag: string | null;
  isp: string | null;
  org: string | null;
  asn: string | null;
  timezone: string | null;
}

export interface NetworkReconInfo {
  geo: GeoLocationInfo;
  ssl: SslInfo;
  nameservers: string[];
  finalUrl: string;
  redirectCount: number;
}

function emptySslInfo(): SslInfo {
  return {
    enabled: false,
    protocol: null,
    cipher: null,
    issuer: null,
    issuerCN: null,
    subjectCN: null,
    validFrom: null,
    validTo: null,
    daysRemaining: null,
    isExpired: false,
    sanCount: 0
  };
}

function normalizeCertField(value: string | string[] | undefined): string | null {
  if (!value) return null;
  return Array.isArray(value) ? value[0] || null : value;
}

function formatShortDate(rawDate: string | undefined): string | null {
  if (!rawDate) return null;
  const ms = Date.parse(rawDate);
  if (Number.isNaN(ms)) return rawDate;
  return new Date(ms).toISOString().split('T')[0];
}

/**
 * Extracts TLS/SSL certificate metadata directly from an active Node.js response socket
 * before the stream ends or closes.
 */
export function extractSocketSecurityInfo(socket: Socket | null | undefined, isHttps: boolean): {
  remoteIp: string | null;
  ssl: SslInfo;
} {
  const remoteIp = socket?.remoteAddress || null;
  if (!isHttps || !socket) {
    return { remoteIp, ssl: emptySslInfo() };
  }

  const tlsSocket = socket as TLSSocket;
  const cert = typeof tlsSocket.getPeerCertificate === 'function' ? tlsSocket.getPeerCertificate(false) : null;
  const protocol = typeof tlsSocket.getProtocol === 'function' ? tlsSocket.getProtocol() : null;
  const cipherObj = typeof tlsSocket.getCipher === 'function' ? tlsSocket.getCipher() : null;

  if (!cert || Object.keys(cert).length === 0) {
    return {
      remoteIp,
      ssl: {
        ...emptySslInfo(),
        enabled: true,
        protocol,
        cipher: cipherObj?.name || null
      }
    };
  }

  const validToMs = cert.valid_to ? Date.parse(cert.valid_to) : NaN;
  const daysRemaining = Number.isNaN(validToMs)
    ? null
    : Math.floor((validToMs - Date.now()) / (1000 * 60 * 60 * 24));
  const sanCount = cert.subjectaltname
    ? cert.subjectaltname.split(',').map((s) => s.trim()).filter(Boolean).length
    : 0;

  return {
    remoteIp,
    ssl: {
      enabled: true,
      protocol,
      cipher: cipherObj?.name || null,
      issuer: normalizeCertField(cert.issuer?.O) || normalizeCertField(cert.issuer?.CN),
      issuerCN: normalizeCertField(cert.issuer?.CN),
      subjectCN: normalizeCertField(cert.subject?.CN),
      validFrom: formatShortDate(cert.valid_from),
      validTo: formatShortDate(cert.valid_to),
      daysRemaining,
      isExpired: daysRemaining !== null && daysRemaining < 0,
      sanCount
    }
  };
}

function isPrivateOrLoopbackIp(ip: string): boolean {
  const normalized = ip.replace(/^::ffff:/i, '').toLowerCase();
  return (
    normalized === '127.0.0.1' ||
    normalized === '::1' ||
    normalized.startsWith('10.') ||
    normalized.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(normalized) ||
    normalized.startsWith('fc') ||
    normalized.startsWith('fd') ||
    normalized.startsWith('fe80:')
  );
}

async function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), ms);
      })
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function resolveIpv4(hostname: string): Promise<string | null> {
  return withTimeout(
    dns
      .lookup(hostname, { family: 4 })
      .then((res) => res.address)
      .catch(() => null),
    2000,
    null
  );
}

async function resolveNameservers(hostname: string): Promise<string[]> {
  const parts = hostname.split('.');
  const candidates: string[] = [];
  for (let i = 0; i <= parts.length - 2; i++) {
    candidates.push(parts.slice(i).join('.'));
  }

  for (const domain of candidates) {
    const records = await withTimeout(
      dns.resolveNs(domain).catch(() => [] as string[]),
      2000,
      [] as string[]
    );
    if (records.length > 0) {
      return records.slice(0, 4);
    }
  }
  return [];
}

function countryCodeToFlag(countryCode: string | null | undefined): string | null {
  if (!countryCode || !/^[A-Za-z]{2}$/.test(countryCode)) return null;
  return String.fromCodePoint(
    ...countryCode
      .toUpperCase()
      .split('')
      .map((char) => 127397 + char.charCodeAt(0))
  );
}

async function fetchJsonWithTimeout(url: string, timeoutMs: number): Promise<any | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchIpGeo(ip: string): Promise<Partial<GeoLocationInfo>> {
  if (isPrivateOrLoopbackIp(ip)) return {};

  // Primary: fast GeoJS lookup
  const geojs = await fetchJsonWithTimeout(
    `https://get.geojs.io/v1/ip/geo/${encodeURIComponent(ip)}.json`,
    3500
  );
  if (geojs?.country) {
    const countryCode = geojs.country_code || null;
    return {
      city: geojs.city || null,
      region: geojs.region || null,
      country: geojs.country || null,
      countryCode,
      flag: countryCodeToFlag(countryCode),
      isp: geojs.organization_name || null,
      org: geojs.organization_name || null,
      asn: geojs.asn ? `AS${geojs.asn}` : null,
      timezone: geojs.timezone || null
    };
  }

  // Fallback: ipwho.is
  const ipwho = await fetchJsonWithTimeout(
    `https://ipwho.is/${encodeURIComponent(ip)}`,
    3500
  );
  if (ipwho?.success) {
    const countryCode = ipwho.country_code || null;
    return {
      city: ipwho.city || null,
      region: ipwho.region || null,
      country: ipwho.country || null,
      countryCode,
      flag: ipwho.flag?.emoji || countryCodeToFlag(countryCode),
      isp: ipwho.connection?.isp || null,
      org: ipwho.connection?.org || null,
      asn: ipwho.connection?.asn ? `AS${ipwho.connection.asn}` : null,
      timezone: ipwho.timezone?.id || null
    };
  }

  return {};
}

/**
 * Resolves public IP, geolocation, ISP/ASN, and DNS nameservers for the target host
 * while keeping total latency strictly bounded.
 */
export async function gatherNetworkRecon(
  finalUrl: string,
  connectedIp: string | null,
  ssl: SslInfo,
  redirectCount: number
): Promise<NetworkReconInfo> {
  let finalHostname = '';
  try {
    finalHostname = new URL(finalUrl).hostname;
  } catch {
    finalHostname = '';
  }

  const [ipv4, nameservers] = finalHostname
    ? await Promise.all([resolveIpv4(finalHostname), resolveNameservers(finalHostname)])
    : [null, []];

  const primaryIp = ipv4 || connectedIp || null;
  const geoDetails = primaryIp ? await fetchIpGeo(primaryIp) : {};

  return {
    geo: {
      ip: primaryIp,
      ipVersion: primaryIp ? (primaryIp.includes(':') ? 'IPv6' : 'IPv4') : null,
      connectedIp,
      city: geoDetails.city || null,
      region: geoDetails.region || null,
      country: geoDetails.country || null,
      countryCode: geoDetails.countryCode || null,
      flag: geoDetails.flag || null,
      isp: geoDetails.isp || null,
      org: geoDetails.org || null,
      asn: geoDetails.asn || null,
      timezone: geoDetails.timezone || null
    },
    ssl,
    nameservers,
    finalUrl,
    redirectCount
  };
}
