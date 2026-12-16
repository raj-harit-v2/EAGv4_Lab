const $ = (id) => document.getElementById(id);
chrome.storage.local.get(["apiKey", "model"], (s) => {
  $("key").value = s.apiKey || "";
  $("model").value = s.model || "";
});
$("save").addEventListener("click", () => {
  chrome.storage.local.set(
    { apiKey: $("key").value.trim(), model: $("model").value.trim() || "claude-sonnet-5-5", cache: {} },
    () => {
      $("msg").textContent = "Saved. Cached results were cleared.";
      setTimeout(() => ($("msg").textContent = ""), 2500);
    }
  );
});
