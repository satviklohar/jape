import { AppWindow, Bell, Camera, ClipboardPaste, Cookie, ExternalLink, FilePen, Hourglass, Keyboard, MapPin, Mic, MonitorUp, Network, Piano, type LucideIcon } from 'lucide-react';
import { parseKind, type BaseKind } from '../../security/permissions-kinds';

// How each permission reads in Jape's UI: a short name (settings rows) and what the site wants to
// do (the prompt: "example.com wants to · Use your camera").

interface KindText {
  icon: LucideIcon;
  name: string;
  wants: string;
}

const TEXT: Record<BaseKind, KindText> = {
  camera: { icon: Camera, name: 'Camera', wants: 'Use your camera' },
  microphone: { icon: Mic, name: 'Microphone', wants: 'Use your microphone' },
  location: { icon: MapPin, name: 'Location', wants: 'Know your location' },
  notifications: { icon: Bell, name: 'Notifications', wants: 'Show notifications' },
  screen: { icon: MonitorUp, name: 'Screen sharing', wants: 'See your screen' },
  midi: { icon: Piano, name: 'MIDI devices', wants: 'Use and reprogram your MIDI devices' },
  clipboard: { icon: ClipboardPaste, name: 'Clipboard', wants: 'See text and images you copy' },
  idle: { icon: Hourglass, name: 'Idle detection', wants: 'Know when you are using your computer' },
  windows: { icon: AppWindow, name: 'Window placement', wants: 'Open and place windows on all your screens' },
  keyboard: { icon: Keyboard, name: 'Keyboard lock', wants: 'Capture keyboard shortcuts' },
  files: { icon: FilePen, name: 'File editing', wants: 'Edit files and folders you chose' },
  localNetwork: { icon: Network, name: 'Local network', wants: 'Connect to devices on your local network' },
  openExternal: { icon: ExternalLink, name: 'Open apps', wants: 'Open another app' },
  storageAccess: { icon: Cookie, name: 'Embedded cookies', wants: 'Let embedded content use its cookies' },
};

export function kindText(kind: string): KindText {
  const parsed = parseKind(kind);
  if (!parsed) return { icon: Cookie, name: kind, wants: kind };
  const base = TEXT[parsed.base];
  if (parsed.base === 'openExternal' && parsed.qualifier)
    return { ...base, name: `Open ${parsed.qualifier}: links`, wants: `Open “${parsed.qualifier}:” links in another app` };
  if (parsed.base === 'storageAccess' && parsed.qualifier)
    return { ...base, name: `Cookies for embedded ${parsed.qualifier}`, wants: `Let embedded ${parsed.qualifier} use its cookies and site data here` };
  return base;
}

export function KindIcon({ kind, size = 15 }: { kind: string; size?: number }) {
  const Icon = kindText(kind).icon;
  return <Icon size={size} strokeWidth={1.9} aria-hidden="true" />;
}
