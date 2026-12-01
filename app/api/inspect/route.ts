import { NextRequest, NextResponse } from 'next/server';
import * as cheerio from 'cheerio';
import https from 'node:https';
import http from 'node:http';
import crypto from 'node:crypto';
import { inspectCollectedData, DetectedTech } from '@/lib/technologies';
import { generateArchitectureSummary } from '@/lib/gemini';
import { extractSocketSecurityInfo, gatherNetworkRecon, SslInfo } from '@/lib/networkRecon';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

interface SmartFetchResult {
  status: number;
  headers: Record<string, string>;
  rawCookies: string[];
  body: string;
  finalUrl: string;
  redirectCount: number;
  remoteIp: string | null;
  ssl: SslInfo;
}

// Bulletproof Fetcher that supports modern HTTPS + Legacy Government/NIC OpenSSL renegotiation
function smartFetch(
  targetUrl: string,
  maxRedirects = 5,
  redirectCount = 0
): Promise<SmartFetchResult> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(targetUrl);
    } catch {
      return reject(new Error('Invalid URL format'));
    }

    const isHttps = parsed.protocol === 'https:';
    const client = isHttps ? https : http;

    const req = client.request(
      parsed,
      {
        method: 'GET',
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
          'Accept':
            'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          'Sec-Ch-Ua': '"Chromium";v="128", "Not;A=Brand";v="24", "Google Chrome";v="128"',
          'Sec-Ch-Ua-Mobile': '?0',
          'Sec-Ch-Ua-Platform': '"Windows"',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
          'Sec-Fetch-User': '?1',
          'Upgrade-Insecure-Requests': '1'
        },
        agent: isHttps
          ? new https.Agent({
              rejectUnauthorized: false,
              secureOptions: crypto.constants.SSL_OP_LEGACY_SERVER_CONNECT
            })
          : undefined,
        timeout: 25000
      },
      (res) => {
        // Handle HTTP Redirects
        if (
          [301, 302, 303, 307, 308].includes(res.statusCode || 0) &&
          res.headers.location &&
          maxRedirects > 0
        ) {
          res.resume();
          const nextUrl = new URL(res.headers.location, targetUrl).toString();
          return resolve(smartFetch(nextUrl, maxRedirects - 1, redirectCount + 1));
        }

        // Extract socket IP and TLS certificate immediately while socket is open
        const { remoteIp, ssl } = extractSocketSecurityInfo(res.socket, isHttps);

        const chunks: Buffer[] = [];
        res.on('data', (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
        res.on('end', () => {
          const headersMap: Record<string, string> = {};
          let rawCookies: string[] = [];

          for (const [key, val] of Object.entries(res.headers)) {
            if (val) {
              if (Array.isArray(val)) {
                headersMap[key.toLowerCase()] = val.join(', ');
                if (key.toLowerCase() === 'set-cookie') {
                  rawCookies = val;
                }
              } else {
                headersMap[key.toLowerCase()] = val;
                if (key.toLowerCase() === 'set-cookie') {
                  rawCookies = [val];
                }
              }
            }
          }

          resolve({
            status: res.statusCode || 200,
            headers: headersMap,
            rawCookies,
            body: Buffer.concat(chunks).toString('utf-8'),
            finalUrl: targetUrl,
            redirectCount,
            remoteIp,
            ssl
          });
        });
      }
    );

    req.on('error', (err) => reject(err));
    req.on('timeout', () => {
      req.destroy();
      reject(new Error('Target website took too long to respond (timeout 25s).'));
    });

    req.end();
  });
}

export async function POST(req: NextRequest) {
  const startTime = Date.now();

  try {
    const body = await req.json();
    let target = body.url?.trim();

    if (!target) {
      return NextResponse.json({ error: 'Please enter a valid website URL.' }, { status: 400 });
    }

    if (!/^https?:\/\//i.test(target)) {
      target = 'https://' + target;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(target);
    } catch {
      return NextResponse.json({ error: 'Invalid URL format provided.' }, { status: 400 });
    }

    let fetchResult: SmartFetchResult;
    try {
      fetchResult = await smartFetch(parsedUrl.toString());
    } catch (err: any) {
      console.error('Fetch error:', err);
      return NextResponse.json(
        { error: `Could not reach target website: ${err?.message || 'Connection failed'}` },
        { status: 502 }
      );
    }

    const { status, headers: headersMap, rawCookies: cookies, body: rawHtml } = fetchResult;
    const $ = cheerio.load(rawHtml);

    // Extract CSP (Content Security Policy) from headers or meta tag
    let cspString =
      headersMap['content-security-policy'] ||
      headersMap['content-security-policy-report-only'] ||
      '';
    if (!cspString) {
      const metaCsp = $('meta[http-equiv="Content-Security-Policy" i]').attr('content');
      if (metaCsp) cspString = metaCsp;
    }

    const scriptSources: string[] = [];
    $('script').each((_, el) => {
      const src = $(el).attr('src');
      if (src) scriptSources.push(src);
    });

    const metaList: { name?: string; property?: string; content: string }[] = [];
    $('meta').each((_, el) => {
      const name = $(el).attr('name');
      const property = $(el).attr('property');
      const content = $(el).attr('content') || '';
      if (content) {
        metaList.push({ name, property, content });
      }
    });

    // 🕵️ HACKER RECONNAISSANCE AUDIT
    const reconClues: string[] = [];
    let securityScore = 100;

    if (headersMap['strict-transport-security']) {
      reconClues.push('✅ Strict-Transport-Security (HSTS) is actively enforced.');
    } else {
      securityScore -= 20;
      reconClues.push('⚠️ Missing HSTS header (SSL downgrade vulnerability risk).');
    }

    if (cspString) {
      reconClues.push('🛡️ Content-Security-Policy (CSP) is implemented & mined for endpoints.');
    } else {
      securityScore -= 20;
      reconClues.push('⚠️ Missing Content-Security-Policy (Vulnerable to XSS injections).');
    }

    const xFrame = headersMap['x-frame-options'];
    if (xFrame) {
      reconClues.push(`🔒 Clickjacking defense active: "X-Frame-Options: ${xFrame}".`);
    } else {
      securityScore -= 15;
      reconClues.push('⚠️ Missing X-Frame-Options (Vulnerable to iframe clickjacking).');
    }

    const serverHeader = headersMap['server'];
    if (serverHeader) {
      reconClues.push(`🔍 Server banner disclosed: "${serverHeader}".`);
    } else {
      reconClues.push('🛡️ Server header is hidden/obfuscated (Hardened against banner grabbing).');
    }

    // Detect technologies with CSP integration
    const detected: DetectedTech[] = inspectCollectedData(
      headersMap,
      cookies,
      rawHtml,
      scriptSources,
      metaList,
      cspString
    );

    // Group by category
    const categories: Record<string, DetectedTech[]> = {
      frontend: [],
      backend: [],
      styling: [],
      cms: [],
      ecommerce: [],
      hosting: [],
      server: [],
      analytics: [],
      payment: [],
      database: []
    };

    for (const item of detected) {
      if (categories[item.category]) {
        categories[item.category].push(item);
      }
    }

    // Run AI Breakdown and Network/IP/SSL Recon in parallel
    const [architecture, network] = await Promise.all([
      generateArchitectureSummary(parsedUrl.hostname, detected),
      gatherNetworkRecon(
        fetchResult.finalUrl,
        fetchResult.remoteIp,
        fetchResult.ssl,
        fetchResult.redirectCount
      )
    ]);

    // Incorporate SSL health into Security Audit
    if (!network.ssl.enabled) {
      securityScore -= 25;
      reconClues.push('⚠️ Unencrypted HTTP connection (No SSL/TLS certificate).');
    } else if (network.ssl.isExpired) {
      securityScore -= 30;
      reconClues.push('🚨 SSL Certificate has EXPIRED!');
    } else if (network.ssl.issuer) {
      const daysText = network.ssl.daysRemaining !== null ? ` (${network.ssl.daysRemaining}d remaining)` : '';
      reconClues.push(
        `🔐 Valid ${network.ssl.protocol || 'TLS'} certificate by ${network.ssl.issuer}${daysText}.`
      );
    }

    const scanTimeMs = Date.now() - startTime;
    const finalScore = Math.max(20, securityScore);

    return NextResponse.json({
      url: parsedUrl.toString(),
      hostname: parsedUrl.hostname,
      status,
      scanTimeMs,
      totalDetected: detected.length,
      detected,
      categories,
      architecture,
      network,
      recon: {
        securityScore: finalScore,
        grade: finalScore >= 80 ? 'A' : finalScore >= 60 ? 'B' : 'C',
        clues: reconClues,
        cookiesCount: cookies.length,
        scriptsCount: scriptSources.length
      }
    });
  } catch (error: any) {
    console.error('Inspection error:', error);
    return NextResponse.json(
      { error: `Internal scanning error: ${error?.message || 'Unknown error'}` },
      { status: 500 }
    );
  }
}
