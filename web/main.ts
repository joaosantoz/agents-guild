import { createApp } from "vue";
import { refuseDrops } from "./images/useDrop.ts";
import App from "./App.vue";
import { isTokenAddress, takeToken } from "./token.ts";

const token = takeToken(location, sessionStorage, (path) => history.replaceState(null, "", path));
addEventListener("hashchange", () => isTokenAddress(location.hash) && location.reload());
refuseDrops(window);
createApp(App, { token }).mount("#app");
