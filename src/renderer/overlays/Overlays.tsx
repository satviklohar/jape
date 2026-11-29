// Floating UI that sits on top of the browser (not inside a workspace): the "Save password?"
// prompt and the browser tools. Mounted once into #overlay-root by main.tsx. Each tool stays mounted
// and shows itself when opened (see tools/tools.ts).
import { SavePrompt } from '../passwords/SavePrompt';
import '../tools/tools';
import { PeekTool } from '../tools/peek/PeekTool';
import { ReaderTool } from '../tools/reader/ReaderTool';
import { ScreenshotTool } from '../tools/screenshot/ScreenshotTool';
import { FocusTool } from '../tools/focus/FocusTool';
import { WebPanels } from '../tools/panels/WebPanels';
import { SiteInfo } from '../security/SiteInfo';
import { PermissionPrompt } from '../security/PermissionPrompt';
import { DownloadWarning } from '../security/DownloadWarning';
import { PerformancePanel } from '../perf/PerformancePanel';
import { ScreenPicker } from '../media/ScreenPicker';
import { QrTool } from '../tools/qr/QrTool';

export function Overlays() {
  return (
    <>
      <SavePrompt />
      <PeekTool />
      <ReaderTool />
      <ScreenshotTool />
      <FocusTool />
      <WebPanels />
      <SiteInfo />
      <PermissionPrompt />
      <DownloadWarning />
      <PerformancePanel />
      <ScreenPicker />
      <QrTool />
    </>
  );
}
