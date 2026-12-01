import React, { useState } from 'react';
import { Globe2, Server, ShieldCheck, ShieldAlert, Lock, Copy, Check, Network, CalendarClock, ExternalLink } from 'lucide-react';
import type { NetworkReconInfo } from '@/lib/networkRecon';

interface ServerSslPanelProps {
  network: NetworkReconInfo;
  hostname: string;
}

export default function ServerSslPanel({ network, hostname }: ServerSslPanelProps) {
  const [copiedIp, setCopiedIp] = useState(false);

  const { geo, ssl, nameservers, finalUrl, redirectCount } = network;

  const handleCopyIp = () => {
    if (!geo.ip) return;
    navigator.clipboard.writeText(geo.ip);
    setCopiedIp(true);
    setTimeout(() => setCopiedIp(false), 1800);
  };

  const locationString = [geo.city, geo.region, geo.country].filter(Boolean).join(', ');

  // Compute SSL certificate lifespan percentage for progress bar
  let validityPercent = 0;
  if (ssl.validFrom && ssl.validTo && ssl.daysRemaining !== null) {
    const startMs = Date.parse(ssl.validFrom);
    const endMs = Date.parse(ssl.validTo);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs > startMs) {
      const totalDays = (endMs - startMs) / (1000 * 60 * 60 * 24);
      validityPercent = Math.max(0, Math.min(100, Math.round((ssl.daysRemaining / totalDays) * 100)));
    }
  }

  const sslBadge = !ssl.enabled
    ? { label: 'No HTTPS', cls: 'bg-rose-500/10 text-rose-400 border-rose-500/30', icon: ShieldAlert }
    : ssl.isExpired
      ? { label: 'Expired', cls: 'bg-rose-500/10 text-rose-400 border-rose-500/30', icon: ShieldAlert }
      : ssl.daysRemaining !== null && ssl.daysRemaining <= 14
        ? { label: `Expiring (${ssl.daysRemaining}d)`, cls: 'bg-amber-500/10 text-amber-400 border-amber-500/30', icon: ShieldAlert }
        : { label: 'Valid SSL', cls: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30', icon: ShieldCheck };

  const SslStatusIcon = sslBadge.icon;

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
      {/* LEFT: SERVER GEOLOCATION, IP & DNS */}
      <div className="rounded-2xl bg-zinc-950/80 border border-zinc-800 p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80 mb-4">
            <div className="flex items-center gap-2 text-zinc-200 font-semibold text-xs tracking-wider uppercase">
              <Globe2 className="w-4 h-4 text-cyan-400" />
              <span>Server Origin &amp; IP Intel</span>
            </div>
            {geo.ipVersion && (
              <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-500/10 text-cyan-300 border border-cyan-500/20">
                {geo.ipVersion}
              </span>
            )}
          </div>

          <div className="space-y-3 text-xs">
            {/* Location */}
            <div className="flex items-start justify-between gap-3">
              <span className="text-zinc-500 shrink-0">Server Location</span>
              <span className="text-zinc-100 font-medium text-right">
                {locationString ? (
                  <>
                    {geo.flag && <span className="mr-1.5">{geo.flag}</span>}
                    {locationString}
                  </>
                ) : (
                  <span className="text-zinc-500 italic">Protected / Unavailable</span>
                )}
              </span>
            </div>

            {/* Real IP */}
            <div className="flex items-center justify-between gap-3">
              <span className="text-zinc-500 shrink-0">Resolved IP</span>
              {geo.ip ? (
                <button
                  onClick={handleCopyIp}
                  title="Click to copy IP address"
                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 hover:border-cyan-500/40 font-mono text-cyan-300 transition-colors"
                >
                  <span>{geo.ip}</span>
                  {copiedIp ? (
                    <Check className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <Copy className="w-3 h-3 text-zinc-500" />
                  )}
                </button>
              ) : (
                <span className="text-zinc-500 font-mono">—</span>
              )}
            </div>

            {/* Network / ISP / ASN */}
            <div className="flex items-start justify-between gap-3">
              <span className="text-zinc-500 shrink-0">Network / Host</span>
              <span className="text-zinc-300 text-right">
                {geo.org || geo.isp || 'Unknown Network'}
                {geo.asn && (
                  <span className="ml-1.5 text-[10px] font-mono px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                    {geo.asn}
                  </span>
                )}
              </span>
            </div>

            {/* DNS Nameservers */}
            {nameservers.length > 0 && (
              <div className="pt-2 border-t border-zinc-800/60">
                <div className="flex items-center gap-1.5 text-[11px] text-zinc-500 mb-2">
                  <Network className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Authoritative DNS Nameservers</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {nameservers.map((ns) => (
                    <span
                      key={ns}
                      className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-zinc-300"
                    >
                      {ns}
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Redirect Path Footer */}
        <div className="mt-4 pt-3 border-t border-zinc-800/60 flex items-center justify-between text-[11px] text-zinc-500">
          <span className="flex items-center gap-1.5 truncate">
            <Server className="w-3 h-3 text-zinc-500 shrink-0" />
            <span className="truncate font-mono">{finalUrl || hostname}</span>
          </span>
          <span className="shrink-0 ml-2 px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
            {redirectCount} {redirectCount === 1 ? 'hop' : 'hops'}
          </span>
        </div>
      </div>

      {/* RIGHT: SSL / TLS CERTIFICATE TRACKER */}
      <div className="rounded-2xl bg-zinc-950/80 border border-zinc-800 p-5 flex flex-col justify-between">
        <div>
          <div className="flex items-center justify-between pb-3 border-b border-zinc-800/80 mb-4">
            <div className="flex items-center gap-2 text-zinc-200 font-semibold text-xs tracking-wider uppercase">
              <Lock className="w-4 h-4 text-emerald-400" />
              <span>SSL / TLS Certificate</span>
            </div>
            <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full border ${sslBadge.cls}`}>
              <SslStatusIcon className="w-3 h-3" />
              {sslBadge.label}
            </span>
          </div>

          {ssl.enabled ? (
            <div className="space-y-3 text-xs">
              {/* Issuer */}
              <div className="flex items-start justify-between gap-3">
                <span className="text-zinc-500 shrink-0">Issued By</span>
                <span className="text-zinc-100 font-semibold text-right">
                  {ssl.issuer || 'Unknown CA'}
                  {ssl.issuerCN && ssl.issuerCN !== ssl.issuer && (
                    <span className="block text-[10px] font-normal text-zinc-400 font-mono">
                      {ssl.issuerCN}
                    </span>
                  )}
                </span>
              </div>

              {/* Subject / SAN */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-zinc-500 shrink-0">Certificate Subject</span>
                <div className="text-right font-mono text-zinc-300">
                  <span>{ssl.subjectCN || hostname}</span>
                  {ssl.sanCount > 1 && (
                    <span className="ml-1.5 text-[10px] px-1.5 py-0.5 rounded bg-zinc-900 border border-zinc-800 text-zinc-400">
                      +{ssl.sanCount - 1} SANs
                    </span>
                  )}
                </div>
              </div>

              {/* Protocol & Cipher */}
              <div className="flex items-center justify-between gap-3">
                <span className="text-zinc-500 shrink-0">Protocol / Cipher</span>
                <span className="text-zinc-300 font-mono text-[11px] text-right">
                  {ssl.protocol || 'TLS'}
                  {ssl.cipher ? ` · ${ssl.cipher}` : ''}
                </span>
              </div>

              {/* Validity Dates & Remaining */}
              {ssl.validTo && (
                <div className="pt-2 border-t border-zinc-800/60 space-y-2">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-zinc-500 flex items-center gap-1.5">
                      <CalendarClock className="w-3.5 h-3.5 text-indigo-400" />
                      <span>Certificate Lifespan</span>
                    </span>
                    <span className={`font-semibold ${
                      ssl.isExpired
                        ? 'text-rose-400'
                        : ssl.daysRemaining !== null && ssl.daysRemaining <= 14
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                    }`}>
                      {ssl.daysRemaining !== null
                        ? ssl.isExpired
                          ? `Expired ${Math.abs(ssl.daysRemaining)} days ago`
                          : `${ssl.daysRemaining} days left`
                        : 'Active'}
                    </span>
                  </div>

                  {validityPercent > 0 && (
                    <div className="w-full h-1.5 rounded-full bg-zinc-900 overflow-hidden border border-zinc-800">
                      <div
                        className={`h-full rounded-full transition-all ${
                          ssl.daysRemaining !== null && ssl.daysRemaining <= 14
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                        }`}
                        style={{ width: `${validityPercent}%` }}
                      />
                    </div>
                  )}

                  <div className="flex items-center justify-between text-[10px] font-mono text-zinc-500">
                    <span>From: {ssl.validFrom || '—'}</span>
                    <span>Expires: {ssl.validTo}</span>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="py-6 text-center text-xs text-rose-400 bg-rose-500/5 rounded-xl border border-rose-500/20">
              Target responded over unencrypted HTTP without TLS/SSL encryption.
            </div>
          )}
        </div>

        <div className="mt-4 pt-3 border-t border-zinc-800/60 flex items-center justify-between text-[11px] text-zinc-500">
          <span>{geo.timezone ? `Server Timezone: ${geo.timezone}` : 'TLS Handshake Verified'}</span>
          {finalUrl && (
            <a
              href={finalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300 transition-colors"
            >
              <span>Visit</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
