import { createApp } from "vue";
import { refuseDrops } from "./images/useDrop.ts";
import App from "./App.vue";
import { givePressFocus } from "./press-focus-page.ts";
import { isTokenAddress, takeToken } from "./token.ts";

const token = takeToken(location, sessionStorage, (path) => history.replaceState(null, "", path));
addEventListener("hashchange", () => isTokenAddress(location.hash) && location.reload());
refuseDrops(window);
givePressFocus(document);
createApp(App, { token }).mount("#app");
