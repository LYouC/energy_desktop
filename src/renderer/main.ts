import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import "./style.css";
import "./portrait.css";

const portrait =
  new URLSearchParams(location.search).get("layout") !== "landscape";
document.documentElement.classList.toggle("portrait", portrait);
createApp(App, { portrait }).use(createPinia()).mount("#app");
