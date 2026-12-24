import { createApp } from "vue";
import App from "./App.vue";
import { takeToken } from "./token.ts";

const token = takeToken(location, sessionStorage, (path) => history.replaceState(null, "", path));
addEventListener("hashchange", () => location.reload());
createApp(App, { token }).mount("#app");
