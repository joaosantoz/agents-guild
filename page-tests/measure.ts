import type { Page } from "@playwright/test";

export type Defect = { readonly kind: string; readonly element: string; readonly measure: string };

export const measure = (page: Page): Promise<readonly Defect[]> => page.evaluate(measureInPage);

// Runs in the page, so it can use nothing from outside itself, and its helpers stay inside it.
// oxlint-disable unicorn/consistent-function-scoping
function measureInPage(): Defect[] {
  const found: Defect[] = [];
  const paint = document.createElement("canvas").getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D;
  type Color = readonly [number, number, number, number];
  const colorOf = (css: string): Color => {
    paint.clearRect(0, 0, 1, 1);
    paint.fillStyle = css;
    paint.fillRect(0, 0, 1, 1);
    const [red = 0, green = 0, blue = 0, alpha = 0] = paint.getImageData(0, 0, 1, 1).data;
    return [red, green, blue, alpha / 255];
  };
  const over = ([red, green, blue, alpha]: Color, [underRed, underGreen, underBlue]: Color): Color => {
    const mix = (top: number, under: number) => top * alpha + under * (1 - alpha);
    return [mix(red, underRed), mix(green, underGreen), mix(blue, underBlue), 1];
  };
  const luminance = (color: Color): number => {
    const [red = 0, green = 0, blue = 0] = color.slice(0, 3).map((part) => (part / 255 <= 0.04045 ? part / 255 / 12.92 : ((part / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const ratio = (first: Color, second: Color): number => {
    const [light = 0, dark = 0] = [luminance(first), luminance(second)].toSorted((one, other) => other - one);
    return (light + 0.05) / (dark + 0.05);
  };

  const parentsOf = (element: Element): Element[] => (element.parentElement ? [element.parentElement, ...parentsOf(element.parentElement)] : []);
  const words = (text: string | null | undefined): string => (text ?? "").replace(/\s+/g, " ").trim();
  // A name holds nothing that depends on the order of the elements, so a change elsewhere keeps it.
  const nameOf = (element: Element): string => {
    const own = (one: Element) => [one.tagName.toLowerCase(), ...[...one.classList].toSorted()].join(".");
    const label = element.getAttribute("aria-label") ?? (element.matches("button, summary, a, .inlineButton") ? words(element.textContent).slice(0, 40) : "");
    const place = parentsOf(element).find((parent) => parent.matches("dialog, section, nav, header, form, article, li, details, [class]") && parent !== document.body);
    return `${own(element)}${label ? ` "${label}"` : ""}${place ? ` in ${own(place)}` : ""}`;
  };
  const report = (kind: string, element: Element, value: string) => found.push({ kind, element: nameOf(element), measure: value });

  // The headings that are there only for a screen reader are cut to nothing on purpose.
  const isForReadersOnly = (element: Element): boolean => [element, ...parentsOf(element)].some((one) => getComputedStyle(one).clipPath === "inset(50%)");
  const isSeen = (element: Element): boolean => {
    const box = element.getBoundingClientRect();
    return box.width > 1 && box.height > 1 && !isForReadersOnly(element) && element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
  };
  const elements = [...document.body.querySelectorAll("*")].filter(isSeen);

  const root = document.documentElement;
  if (root.scrollWidth > root.clientWidth) found.push({ kind: "scrolls sideways", element: "page", measure: `${root.scrollWidth} px of content in ${root.clientWidth} px` });

  const hasWholeTextElsewhere = (element: Element): boolean => {
    const whole = words(element.textContent);
    return [element, ...parentsOf(element)].some((one) => words(one.getAttribute("title")).includes(whole) || words(one.getAttribute("aria-label")).includes(whole));
  };
  const textOf = (element: Element): Text[] => [...element.childNodes].filter((node): node is Text => node instanceof Text && words(node.data) !== "");
  const boxesOf = (node: Text): DOMRect[] => {
    // Only the words: the spaces at the end of a line that breaks can pass the edge, and nobody sees them.
    return [...node.data.matchAll(/\S+/g)].flatMap(({ index, 0: word }) => {
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + word.length);
      return [...range.getClientRects()].filter((box) => box.width > 0);
    });
  };
  const cutBy = (element: Element, box: DOMRect): number => {
    let isBeside = false;
    for (const holder of [element, ...parentsOf(element)]) {
      if (holder === document.body || holder === root) break;
      const style = getComputedStyle(holder);
      if (style.display === "inline" || style.display === "contents") continue;
      const edge = holder.getBoundingClientRect();
      const sideways = Math.max(box.right - edge.right, edge.left - box.left);
      if (style.overflowX === "auto" || style.overflowX === "scroll") return 0;
      if (sideways > 1 && (!isBeside || style.overflowX !== "visible")) return sideways;
      const isClipped = style.overflowY === "hidden" || style.overflowY === "clip";
      const below = Math.max(box.bottom - edge.bottom, edge.top - box.top);
      // Half a line is the leading of the font, which may pass the edge without cutting a letter.
      if (isClipped && below > box.height / 4) return below;
      if (style.overflowY === "auto" || style.overflowY === "scroll") return 0;
      // A negative margin as wide as the element puts it beside its holder on purpose, and it isn't cut there.
      isBeside ||= Math.min(Number.parseFloat(style.marginLeft), Number.parseFloat(style.marginRight)) <= -edge.width;
    }
    return Math.max(box.right - root.clientWidth, -box.left, 0);
  };

  for (const element of elements) {
    const nodes = textOf(element);
    if (!nodes.length || element.matches("option")) continue;
    const style = getComputedStyle(element);
    const cut = Math.max(0, ...nodes.flatMap(boxesOf).map((box) => cutBy(element, box)));
    const isEllipsis = [element, ...parentsOf(element)].some((one) => getComputedStyle(one).textOverflow === "ellipsis");
    if (cut > 1 && !(isEllipsis && hasWholeTextElsewhere(element))) report("text out of its place", element, `${Math.round(cut)} px outside`);

    if (element.closest(":disabled, [aria-disabled='true']")) continue;
    const behind = [element, ...parentsOf(element)].map((one) => getComputedStyle(one));
    const opaque = behind.findIndex((one) => colorOf(one.backgroundColor)[3] === 1);
    const layers = behind.slice(0, opaque === -1 ? behind.length : opaque + 1);
    if (layers.some((one) => one.backgroundImage !== "none")) {
      report("contrast unknown", element, "over a picture or a gradient");
      continue;
    }
    // Under the page is the canvas of the browser, which follows the color scheme.
    const canvas: Color = matchMedia("(prefers-color-scheme: dark)").matches ? [18, 18, 18, 1] : [255, 255, 255, 1];
    const background = layers.reduceRight((under, one) => over(colorOf(one.backgroundColor), under), canvas);
    const opacity = behind.reduce((product, one) => product * Number(one.opacity), 1);
    const [red, green, blue, alpha] = colorOf(style.color);
    const size = Number.parseFloat(style.fontSize);
    const needed = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
    const contrast = ratio(over([red, green, blue, alpha * opacity], background), background);
    if (contrast < needed) report("low contrast", element, `${contrast.toFixed(2)}, needs ${needed}`);
  }

  // The element that isolates a link from the direction of the text is still in the sentence.
  const isInSentence = ({ parentElement: parent }: Element): boolean => parent !== null && (textOf(parent).length > 0 || (parent.matches("span.outside") && isInSentence(parent)));
  const controls = "button, summary, select, [role='button'], input[type='button'], input[type='submit'], input[type='reset'], input[type='checkbox'], input[type='radio'], a[href]";
  for (const element of elements.filter((one) => one.matches(controls))) {
    // A mark inside a sentence, such as the key of a card or a path, is as a link in it.
    if (element.matches("a, .inlineButton") && isInSentence(element)) continue;
    // A click on the label of a box marks it, so the label is its target.
    const { width, height } = ((element.matches("input") && element.closest("label")) || element).getBoundingClientRect();
    // A box of 23.99 px is a box of 24 px.
    if (width < 23.5 || height < 23.5) report("small button", element, `${Math.round(width)} x ${Math.round(height)} px, needs 24 x 24`);
  }

  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const takesTime = (durations: string) => durations.split(",").some((one) => Number.parseFloat(one) > 0);
    for (const element of elements) {
      const style = getComputedStyle(element);
      if (style.animationName !== "none" && takesTime(style.animationDuration)) report("moves with less movement", element, `animation of ${style.animationDuration}`);
      if (takesTime(style.transitionDuration)) report("moves with less movement", element, `transition of ${style.transitionDuration}`);
    }
  }
  return found;
}
