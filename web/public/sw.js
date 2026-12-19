// Parsec's service worker: shows printer alerts pushed by the server (PARSEC-T-17.6). Nothing is cached here.
self.addEventListener("push", (event) => {
  let d;
  try {
    d = event.data ? event.data.json() : {};
  } catch {
    d = { title: "", body: event.data ? event.data.text() : "" };
  }
  event.waitUntil(self.registration.showNotification(d.title || "Printer alert", { body: d.body || "", tag: d.tag, data: { url: d.url || "/printers" }, icon: "/favicon.svg" }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || "/printers";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((wins) => {
      for (const w of wins) if (w.url.startsWith(self.location.origin)) return w.focus().then(() => w.navigate(url));
      return self.clients.openWindow(url);
    }),
  );
});
