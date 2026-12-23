export const SETUP_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Telegram listener setup</title>
  <style>
    body { font: 16px system-ui, sans-serif; max-width: 36rem; margin: 3rem auto; padding: 0 1rem; }
    label { display: block; margin: 1rem 0 .3rem; }
    input, button { box-sizing: border-box; font: inherit; padding: .6rem; width: 100%; }
    button { margin-top: 1rem; cursor: pointer; }
    [hidden] { display: none !important; }
    #status { white-space: pre-wrap; margin-top: 1rem; }
    #messages { list-style: none; padding: 0; }
    #messages li { border-top: 1px solid #ccc; padding: .8rem 0; overflow-wrap: anywhere; }
    .message-meta { color: #555; font-size: .85rem; margin: 0 0 .4rem; }
    .message-text { margin: 0; white-space: pre-wrap; }
    nav { display: flex; gap: 1rem; margin: 1rem 0; }
    #chat-list { padding: 0; list-style: none; }
    #chat-list li { border-top: 1px solid #ccc; padding: .8rem 0; }
    .chat-name { font-weight: 600; }
    .chat-id { font-family: monospace; overflow-wrap: anywhere; }
  </style>
</head>
<body>
  <h1>Telegram listener setup</h1>
  <p>Use this page to authorize your Telegram account. Telegram sends the login code to your app or phone.</p>
  <form id="token-form">
    <label for="token">Setup token</label>
    <input id="token" type="password" autocomplete="off" required>
    <button>Unlock setup</button>
  </form>
  <form id="phone-form" hidden>
    <label for="phone">Telegram phone number, including country code</label>
    <input id="phone" type="tel" placeholder="+15551234567" required>
    <button>Send login code</button>
  </form>
  <form id="code-form" hidden>
    <label for="code">Telegram login code</label>
    <input id="code" inputmode="numeric" autocomplete="one-time-code" required>
    <button>Verify code</button>
    <button id="resend-code" type="button">Send a new code</button>
  </form>
  <form id="password-form" hidden>
    <label for="password">Telegram two-step verification password</label>
    <input id="password" type="password" autocomplete="current-password" required>
    <button>Verify password</button>
  </form>
  <p id="status" role="status">Enter your setup token to begin.</p>
  <button id="refresh-status" type="button" hidden>Refresh status</button>
  <nav id="page-nav" aria-label="Message views" hidden>
    <a href="/">Live messages</a>
    <a href="/chats">All chat IDs</a>
  </nav>
  <section id="live-messages" hidden>
    <h2>Live messages</h2>
    <p id="stream-status" role="status">Connecting to message stream…</p>
    <ol id="messages" aria-live="polite"></ol>
  </section>
  <section id="chats-page" hidden>
    <h2>All chat IDs</h2>
    <p id="chats-status" role="status">Chat list has not been loaded.</p>
    <button id="refresh-chats" type="button">Load all chats</button>
    <ol id="chat-list"></ol>
  </section>
  <script>
    let token = "";
    let eventStreamController = null;
    let chatsLoaded = false;
    let chatsLoading = false;
    let refreshingStatus = false;
    const statusText = document.getElementById("status");
    const refreshStatusButton = document.getElementById("refresh-status");
    const streamStatus = document.getElementById("stream-status");
    const messageList = document.getElementById("messages");
    const chatsStatus = document.getElementById("chats-status");
    const chatList = document.getElementById("chat-list");
    const refreshChatsButton = document.getElementById("refresh-chats");
    const forms = ["phone-form", "code-form", "password-form"];
    const hideForms = () => forms.forEach((id) => document.getElementById(id).hidden = true);
    const showStatus = (value) => { statusText.textContent = value; };
    function stopEventStream() {
      if (eventStreamController) {
        eventStreamController.abort();
        eventStreamController = null;
      }
    }
    function addMessage(message) {
      const item = document.createElement("li");
      const metadata = document.createElement("p");
      metadata.className = "message-meta";
      metadata.textContent = (message.receivedAt || "Received")
        + " · Chat " + (message.chatId || "unknown")
        + " · Sender " + (message.senderId || "unknown");
      const text = document.createElement("p");
      text.className = "message-text";
      text.textContent = message.text || (message.mediaType ? "[" + message.mediaType + "]" : "[No text]");
      item.append(metadata, text);
      messageList.prepend(item);
      while (messageList.children.length > 100) {
        messageList.lastElementChild.remove();
      }
    }
    function processEventFrame(frame) {
      let eventName = "message";
      const data = [];
      for (const line of frame.split(/\\r?\\n/)) {
        if (line.startsWith(":")) continue;
        const separator = line.indexOf(":");
        const field = separator < 0 ? line : line.slice(0, separator);
        const value = separator < 0 ? "" : line.slice(separator + 1).replace(/^ /, "");
        if (field === "event") eventName = value;
        if (field === "data") data.push(value);
      }
      if (eventName === "message" && data.length) {
        addMessage(JSON.parse(data.join("\\n")));
      }
    }
    async function consumeEventStream(controller) {
      while (token && !controller.signal.aborted) {
        try {
          const response = await fetch("/api/events", {
            headers: { Authorization: "Bearer " + token },
            signal: controller.signal
          });
          if (!response.ok) {
            const result = await response.json();
            throw new Error(result.error || "Live message connection failed.");
          }
          if (!response.body) throw new Error("This browser cannot read the live message stream.");
          streamStatus.textContent = "Connected; waiting for new messages…";
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";
          while (!controller.signal.aborted) {
            const chunk = await reader.read();
            if (chunk.done) break;
            buffer += decoder.decode(chunk.value, { stream: true });
            const frames = buffer.split(/\\r?\\n\\r?\\n/);
            buffer = frames.pop();
            for (const frame of frames) processEventFrame(frame);
          }
        } catch (error) {
          if (controller.signal.aborted) return;
          streamStatus.textContent = error.message + " Reconnecting…";
        }
        if (!controller.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    }
    function startEventStream() {
      if (eventStreamController) return;
      eventStreamController = new AbortController();
      const controller = eventStreamController;
      consumeEventStream(controller).finally(() => {
        if (eventStreamController === controller) eventStreamController = null;
      });
    }
    async function loadChats() {
      if (chatsLoading || !token) return;
      chatsLoading = true;
      refreshChatsButton.disabled = true;
      chatsStatus.textContent = "Loading all chats from Telegram… This can take a while for accounts with many conversations.";
      try {
        const result = await api("/api/chats");
        chatList.replaceChildren();
        for (const chat of result.chats) {
          const item = document.createElement("li");
          const name = document.createElement("div");
          name.className = "chat-name";
          name.textContent = chat.title + " (" + chat.type + ")";
          const id = document.createElement("div");
          id.className = "chat-id";
          id.textContent = chat.chatId;
          item.append(name, id);
          chatList.append(item);
        }
        chatsLoaded = true;
        chatsStatus.textContent = result.chats.length
          ? "Found " + result.chats.length + " chats. Use an ID below for TELEGRAM_CHAT_IDS."
          : "No chats were found for this Telegram account.";
      } catch (error) {
        chatsStatus.textContent = error.message;
      } finally {
        chatsLoading = false;
        refreshChatsButton.disabled = false;
      }
    }
    function showPage() {
      if (!token) return;
      const showChats = window.location.pathname === "/chats";
      document.getElementById("page-nav").hidden = false;
      document.getElementById("live-messages").hidden = showChats;
      document.getElementById("chats-page").hidden = !showChats;
      if (showChats) {
        stopEventStream();
        if (!chatsLoaded) loadChats();
      } else {
        startEventStream();
      }
    }
    async function api(path, body) {
      const options = { method: body ? "POST" : "GET", headers: { Authorization: "Bearer " + token } };
      if (body) {
        options.headers["Content-Type"] = "application/json";
        options.body = JSON.stringify(body);
      }
      const response = await fetch(path, options);
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Request failed.");
      return result;
    }
    function render(state) {
      hideForms();
      if (state.status === "needs_login") {
        stopEventStream();
        document.getElementById("page-nav").hidden = true;
        document.getElementById("live-messages").hidden = true;
        document.getElementById("chats-page").hidden = true;
        document.getElementById("phone-form").hidden = false;
        showStatus("Enter the phone number for the Telegram account this listener should use.");
      } else if (state.status === "awaiting_code") {
        stopEventStream();
        document.getElementById("page-nav").hidden = true;
        document.getElementById("live-messages").hidden = true;
        document.getElementById("chats-page").hidden = true;
        document.getElementById("code-form").hidden = false;
        showStatus("Enter the login code sent by Telegram" + (state.delivery ? " (" + state.delivery + ")" : "") + ".");
      } else if (state.status === "awaiting_password") {
        stopEventStream();
        document.getElementById("page-nav").hidden = true;
        document.getElementById("live-messages").hidden = true;
        document.getElementById("chats-page").hidden = true;
        document.getElementById("password-form").hidden = false;
        showStatus("This account requires its Telegram two-step verification password.");
      } else if (state.status === "authorized") {
        showStatus("Telegram account connected.");
        showPage();
      } else {
        stopEventStream();
        document.getElementById("page-nav").hidden = true;
        document.getElementById("live-messages").hidden = true;
        document.getElementById("chats-page").hidden = true;
        showStatus("Current status: " + state.status);
      }
    }
    document.querySelectorAll("#page-nav a").forEach((link) => {
      link.addEventListener("click", (event) => {
        event.preventDefault();
        if (window.location.pathname !== link.pathname) {
          window.history.pushState(null, "", link.pathname);
        }
        showPage();
      });
    });
    window.addEventListener("popstate", showPage);
    refreshChatsButton.addEventListener("click", loadChats);
    async function refresh() {
      if (!token || refreshingStatus) return;
      refreshingStatus = true;
      refreshStatusButton.disabled = true;
      try { render(await api("/api/status")); }
      catch (error) { showStatus(error.message); }
      finally {
        refreshingStatus = false;
        refreshStatusButton.disabled = false;
      }
    }
    refreshStatusButton.addEventListener("click", refresh);
    document.getElementById("token-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      token = document.getElementById("token").value;
      try {
        render(await api("/api/status"));
        refreshStatusButton.hidden = false;
        document.getElementById("token-form").hidden = true;
        document.getElementById("token").value = "";
      } catch (error) {
        token = "";
        document.getElementById("token").value = "";
        showStatus(error.message);
      }
    });
    document.getElementById("phone-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      await requestCode();
    });
    document.getElementById("resend-code").addEventListener("click", requestCode);
    async function requestCode() {
      const phoneNumber = document.getElementById("phone").value.trim();
      if (!phoneNumber) {
        hideForms();
        document.getElementById("phone-form").hidden = false;
        showStatus("Enter your phone number to request a new login code.");
        return;
      }
      try {
        render(await api("/api/login/start", { phoneNumber }));
      } catch (error) { showStatus(error.message); }
    }
    document.getElementById("code-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const code = document.getElementById("code");
      try { render(await api("/api/login/code", { code: code.value.trim() })); }
      catch (error) { showStatus(error.message); }
      finally { code.value = ""; }
    });
    document.getElementById("password-form").addEventListener("submit", async (event) => {
      event.preventDefault();
      const password = document.getElementById("password");
      try { render(await api("/api/login/password", { password: password.value })); }
      catch (error) { showStatus(error.message); }
      finally { password.value = ""; }
    });
  </script>
</body>
</html>`;
