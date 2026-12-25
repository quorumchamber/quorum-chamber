// Apple's iPhone simulator, and an app that is nothing but a web view: what a link opens in when it is pressed inside an app.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.woff2': 'font/woff2', '.txt': 'text/plain' };
export const simctl = (...a: string[]) => execFileSync('xcrun', ['simctl', ...a], { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });

/** Builds the app with the web view and puts it on the simulator. Its keychain entry is where the web view keeps the key that wraps the page's keys. */
export function app(): string {
  const id = 'dev.quorum.webview', dir = join(mkdtempSync(join(tmpdir(), 'quorum-app-')), 'Webview.app'), sdk = execFileSync('xcrun', ['--sdk', 'iphonesimulator', '--show-sdk-path'], { encoding: 'utf8' }).trim();
  mkdirSync(dir);
  writeFileSync(join(dir, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${id}</string><key>CFBundleName</key><string>Webview</string><key>CFBundleExecutable</key><string>Webview</string><key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>1.0</string><key>CFBundleVersion</key><string>1</string><key>MinimumOSVersion</key><string>17.0</string><key>UILaunchScreen</key><dict/><key>UIViewControllerBasedStatusBarAppearance</key><true/><key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict></dict></plist>`);
  // An app from the store has an identity the keychain knows it by. On the simulator that is a section in the program.
  const rights = join(dir, '../rights.plist');
  writeFileSync(rights, `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd"><plist version="1.0"><dict><key>application-identifier</key><string>QUORUMTEST.${id}</string><key>keychain-access-groups</key><array><string>QUORUMTEST.${id}</string></array></dict></plist>`);
  execFileSync('xcrun', ['swiftc', '-parse-as-library', ...(process.env.APP === 'plain' ? [] : ['-Xlinker', '-sectcreate', '-Xlinker', '__TEXT', '-Xlinker', '__entitlements', '-Xlinker', rights]), '-sdk', sdk, '-target', `${process.arch === 'arm64' ? 'arm64' : 'x86_64'}-apple-ios17.0-simulator`, join(dirname(fileURLToPath(import.meta.url)), 'main.swift'), '-o', join(dir, 'Webview')], { stdio: 'inherit' });
  execFileSync('codesign', ['--force', '--sign', '-', dir], { stdio: 'ignore' });
  simctl('install', 'booted', dir);
  return id;
}
