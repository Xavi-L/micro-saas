import { SplitToolbar } from './SplitToolbar';
import { VirtualThumbnailGrid } from './VirtualThumbnailGrid';
import { ZoomLightbox } from './ZoomLightbox';

/**
 * Step 2 workspace: toolbar plus a virtualized thumbnail grid that fills the
 * remaining viewport height above the status bar, with an on-demand
 * full-screen zoom overlay (spec 02 §2 Step 2).
 */
export function SplitStep() {
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <SplitToolbar />
      <VirtualThumbnailGrid />
      <ZoomLightbox />
    </div>
  );
}
