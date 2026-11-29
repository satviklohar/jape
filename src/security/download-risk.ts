// Which downloads get a "Keep or discard?" warning. Pure, no Node or Electron (the renderer imports
// the types). Jape judges files by type only — it doesn't scan them or know their reputation — so
// the warning says exactly that.

export type RiskKind = 'mac-app' | 'installer' | 'script' | 'profile' | 'windows' | 'android' | 'linux' | 'java' | 'disguised' | 'hidden-characters';

export interface DownloadRisk {
  kind: RiskKind;
  /** One short sentence for the warning card. */
  reason: string;
}

/** What main sends the UI on 'sec:downloadWarning' (and returns from 'sec:pendingDownloads'). */
export interface DownloadWarningInfo {
  id: number;
  filename: string;
  /** Where the file comes from (the download link's host), '' when unknown (blob:/data:). */
  host: string;
  /** Bytes; 0 when the server didn't say. */
  size: number;
  kind: RiskKind;
  reason: string;
}

const EXTENSIONS: Record<string, RiskKind> = {};
const add = (kind: RiskKind, list: string) => list.split(' ').forEach((ext) => (EXTENSIONS[ext] = kind));
add('mac-app', 'app dmg sparsebundle sparseimage action workflow prefpane qlgenerator saver kext plugin osax dylib');
add('installer', 'pkg mpkg');
add('script', 'command tool sh bash zsh csh ksh fish py pyc pyw rb pl scpt scptd applescript terminal');
add('profile', 'mobileconfig');
add('windows', 'exe msi msp msix appx appxbundle bat cmd ps1 psm1 vbs vbe jse wsf wsh scr com cpl hta lnk reg pif gadget');
add('android', 'apk aab xapk');
add('linux', 'deb rpm appimage run snap flatpak');
add('java', 'jar jnlp class');

// Compound archives whose inner type is an app ("Something.app.zip").
const COMPOUND = /\.(app|pkg|mpkg|workflow|prefpane|action)\.(zip|tar|tgz|gz|bz2|xz|7z|rar)$/i;

const REASONS: Record<RiskKind, string> = {
  'mac-app': 'Apps and disk images can run code on your Mac.',
  installer: 'Installer packages can change system files on your Mac.',
  script: 'Scripts run commands on your Mac when opened.',
  profile: 'Configuration profiles can change your Mac\'s network, security and device settings.',
  windows: 'This is a Windows program or script. It can\'t run on a Mac by itself, but it can harm Windows PCs you share it with.',
  android: 'This is an Android app. It can harm phones you install it on.',
  linux: 'This is a Linux package or program that can run code on Linux computers.',
  java: 'Java programs can run code on your Mac if Java is installed.',
  disguised: 'This file is named to look like a document but is a program.',
  'hidden-characters': 'This file\'s name contains hidden characters that can disguise its real type.',
};

const MIMES: Record<string, RiskKind> = {
  'application/x-apple-diskimage': 'mac-app',
  'application/x-diskcopy': 'mac-app',
  'application/vnd.apple.installer+xml': 'installer',
  'application/x-newton-compatible-pkg': 'installer',
  'application/x-sh': 'script',
  'application/x-shellscript': 'script',
  'text/x-shellscript': 'script',
  'application/x-csh': 'script',
  'text/x-python': 'script',
  'application/x-python-code': 'script',
  'text/x-perl': 'script',
  'application/x-perl': 'script',
  'text/x-ruby': 'script',
  'application/x-ruby': 'script',
  'application/x-apple-aspen-config': 'profile',
  'application/x-msdownload': 'windows',
  'application/x-msdos-program': 'windows',
  'application/x-dosexec': 'windows',
  'application/x-ms-installer': 'windows',
  'application/x-msi': 'windows',
  'application/vnd.microsoft.portable-executable': 'windows',
  'application/x-bat': 'windows',
  'application/hta': 'windows',
  'application/vnd.android.package-archive': 'android',
  'application/x-debian-package': 'linux',
  'application/vnd.debian.binary-package': 'linux',
  'application/x-rpm': 'linux',
  'application/x-redhat-package-manager': 'linux',
  'application/x-executable': 'linux',
  'application/java-archive': 'java',
  'application/x-java-archive': 'java',
  'application/x-java-jnlp-file': 'java',
};

// What a disguised program pretends to be ("invoice.pdf.exe").
const DOCUMENT_EXTS = new Set(
  'pdf doc docx xls xlsx ppt pptx txt rtf csv odt ods odp pages numbers key jpg jpeg png gif heic webp bmp tif tiff svg mp3 mp4 m4a mov avi mkv wav zip html htm'.split(' '),
);

// Right-to-left overrides and other invisible format characters (e.g. "invoice‮fdp.exe").
const HIDDEN = /[​-‏‪-‮⁦-⁩﻿]/;

/** Lower-case extensions of a file name, last first: "A.Pdf.EXE " → ['exe', 'pdf']. */
function extensions(filename: string): string[] {
  const name = filename.trim().replace(/[.\s]+$/, ''); // "setup.exe. " is still an .exe
  const parts = name.split('.').slice(1).map((p) => p.trim().toLowerCase());
  return parts.reverse();
}

/** The warning a download needs, or null when its type is harmless enough to save quietly. */
export function assessDownload(filename: string, mimeType = ''): DownloadRisk | null {
  const name = String(filename ?? '');
  const base = name.split(/[\\/]/).pop() ?? '';
  const make = (kind: RiskKind): DownloadRisk => ({ kind, reason: REASONS[kind] });
  if (HIDDEN.test(base)) return make('hidden-characters');
  const [last, previous] = extensions(base);
  const byExt = last ? EXTENSIONS[last] : undefined;
  if (byExt && previous && DOCUMENT_EXTS.has(previous)) return make('disguised');
  if (byExt) return make(byExt);
  if (COMPOUND.test(base.trim())) return make('mac-app');
  const mime = String(mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (MIMES[mime]) return make(MIMES[mime]);
  return null;
}
