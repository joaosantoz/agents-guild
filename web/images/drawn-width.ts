let pen: CanvasRenderingContext2D | null = null;

// The width of a name with the font of `.fileName`.
export function drawnWidth(text: string): number {
  pen ??= document.createElement("canvas").getContext("2d");
  if (!pen) return text.length * 9;
  pen.font = `600 13px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width;
}
