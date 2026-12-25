/** Maps a native surface into an element box following its CSS `object-fit`.
 * Only canvases stretch with `fill`; other boxes and `contain` keep native proportions.
 */
export function objectFitPlacement(
  element: Element,
  rect: {readonly width: number; readonly height: number},
  width: number,
  height: number,
): {scaleX: number; scaleY: number; offsetX: number; offsetY: number} {
  const fill =
    element.localName === 'canvas' &&
    element.ownerDocument.defaultView?.getComputedStyle(element).objectFit === 'fill';
  const scale = Math.min(rect.width / width, rect.height / height);
  const scaleX = fill ? rect.width / width : scale,
    scaleY = fill ? rect.height / height : scale;
  return {
    scaleX,
    scaleY,
    offsetX: (rect.width - width * scaleX) / 2,
    offsetY: (rect.height - height * scaleY) / 2,
  };
}

/** The canvas pixel under a mouse event, which can be outside the canvas. */
export function canvasPoint(canvas: HTMLCanvasElement, event: MouseEvent): {x: number; y: number} {
  const rect = canvas.getBoundingClientRect();
  const fit = objectFitPlacement(canvas, rect, canvas.width, canvas.height);
  return {
    x: Math.floor((event.clientX - rect.left - fit.offsetX) / (fit.scaleX || 1)),
    y: Math.floor((event.clientY - rect.top - fit.offsetY) / (fit.scaleY || 1)),
  };
}
