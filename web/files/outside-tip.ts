import { isApple } from "../search/shortcut.ts";

export const outsideTip = `Open here. ${isApple(navigator) ? "⌘ click" : "Ctrl click"} opens it outside the app`;
