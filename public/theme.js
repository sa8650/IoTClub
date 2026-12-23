// Runs before the first paint so the saved theme never flashes. Kept as a file because the CSP blocks inline scripts.
(function () {
  try {
    var saved = localStorage.getItem("iotclub:theme");
    var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.classList.toggle("dark", dark);
  } catch (e) { /* storage can be blocked */ }
})();
