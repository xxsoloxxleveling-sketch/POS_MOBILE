export const POS_LAYOUT = Object.freeze({
  desktopBreakpointPx: 1280,
  productFr: 1.1,
  orderFr: 0.9,
  orderMinWidthPx: 420,
  desktopGridClass: 'xl:grid-cols-[minmax(0,1.1fr)_minmax(420px,0.9fr)]',
});

export const posLayoutMode = (viewportWidth, sidebarWidth = 256, shellGapPx = 48) => {
  const available = Math.max(0, viewportWidth - sidebarWidth - shellGapPx);
  const canProtectOrder = available >= POS_LAYOUT.orderMinWidthPx * 2;
  return viewportWidth >= POS_LAYOUT.desktopBreakpointPx && canProtectOrder ? 'balanced-two-column' : 'stacked';
};

export const posDesktopOrderShare = () => POS_LAYOUT.orderFr / (POS_LAYOUT.productFr + POS_LAYOUT.orderFr);
