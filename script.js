"use strict";
const $ = (id) => document.getElementById(id);
const read = (key, fallback) => {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
};
const write = (key, value) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
};
const configDefault = {
  broker: "wss://broker.emqx.io:8084/mqtt",
  topic: "maquete/ifpa/env-a7f29/telemetria",
  status: "maquete/ifpa/env-a7f29/status",
  user: "",
};
const example = {
  temperatura: 28.5,
  umidade: 72,
  indiceUV: 6.5,
  gas: 18,
  gasRaw: 185,
};
const specs = [
  {
    key: "temperatura",
    label: "Temperatura",
    unit: "°C",
    icon: "♨",
    min: 0,
    max: 50,
    sensor: "DHT11",
    risk: (v) =>
      v >= 40 || v <= 10 ? "high" : v >= 35 || v <= 18 ? "attention" : "normal",
  },
  {
    key: "umidade",
    label: "Umidade do ar",
    unit: "%",
    icon: "◈",
    min: 0,
    max: 100,
    sensor: "DHT11",
    risk: (v) =>
      v < 20 || v > 90 ? "high" : v < 40 || v > 70 ? "attention" : "normal",
  },
  {
    key: "indiceUV",
    label: "UV simulado",
    unit: "/ 11",
    icon: "☀",
    min: 0,
    max: 11,
    sensor: "LDR",
    risk: (v) => (v >= 8 ? "high" : v >= 3 ? "attention" : "normal"),
  },
  {
    key: "gas",
    label: "Gás relativo",
    unit: "%",
    icon: "≋",
    min: 0,
    max: 100,
    sensor: "MQ-2",
    risk: (v) => (v >= 70 ? "high" : v >= 40 ? "attention" : "normal"),
  },
];
const valid = (v, min = -Infinity, max = Infinity) =>
  typeof v === "number" && Number.isFinite(v) && v >= min && v <= max;
const blank = () => ({
  temperatura: null,
  umidade: null,
  indiceUV: null,
  gas: null,
  gasRaw: null,
});
const format = (v) =>
  valid(v)
    ? v.toLocaleString("pt-BR", {
        minimumFractionDigits: 1,
        maximumFractionDigits: 1,
      })
    : "—";
const time = (t) => (t ? new Date(t).toLocaleString("pt-BR") : "—");
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const TELEMETRY_TIMEOUT = 5000;
let connectionPhase = "idle",
  connectedAt = 0,
  connectionError = "";
let history = read("eco_v2_history", []);
if (!Array.isArray(history)) history = [];
history = history
  .filter(
    (x) => x && valid(x.at) && ["mqtt", "manual", "sim"].includes(x.source),
  )
  .slice(-150);
let manual = { ...example, ...read("eco_v2_manual", {}) },
  mode = "sim",
  source = "sim",
  values = blank(),
  last = 0,
  lastReal = 0,
  client = null,
  broker = false,
  deviceStatus = null,
  simTick = 0,
  toastTimer;
const labels = { mqtt: "MQTT", manual: "Manual", sim: "Simulação" };
function notify(text) {
  $("toast").textContent = text;
  $("toast").classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("visible"), 4000);
}
function route() {
  const requested = location.hash.slice(1);
  const page = ["inicio", "dados", "historico", "equipe", "config"].includes(
    requested,
  )
    ? requested
    : "inicio";
  document.querySelectorAll(".page").forEach((e) => (e.hidden = e.id !== page));
  document.querySelectorAll("nav a").forEach((a) => {
    const active = a.hash === "#" + page;
    a.classList.toggle("active", active);
    if (active) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  window.scrollTo(0, 0);
  if (page === "inicio") renderChart();
}
window.addEventListener("hashchange", route);
function makeCards() {
  for (const id of ["homeMetrics", "detailMetrics"])
    $(id).innerHTML = specs
      .map(
        (s) =>
          `<article class="metric" data-key="${s.key}" data-risk="unknown"><div class="metric-top"><span>${s.label}</span><b aria-hidden="true">${s.icon}</b></div><div class="reading"><span data-value>—</span> <small>${s.unit}</small></div><div class="meter" role="progressbar" aria-label="Escala de ${s.label}" aria-valuemin="0" aria-valuemax="100"><i></i></div><p class="risk">Sem leitura</p><p class="muted">${s.sensor} · ${id === "detailMetrics" ? "Medição do sensor" : "Estação 01"}</p></article>`,
      )
      .join("");
}
function connectionState(recent) {
  if (mode !== "real")
    return {
      kind: "idle",
      title: "Modo demonstração",
      detail: "Dados locais. Conecte ao broker para receber dados reais.",
    };
  if (!broker) {
    if (connectionPhase === "connecting")
      return {
        kind: "waiting",
        title: "Conectando ao broker MQTT",
        detail: "Aguardando a conexão com o servidor.",
      };
    if (connectionPhase === "idle")
      return {
        kind: "waiting",
        title: "Broker desconectado",
        detail: "Conecte ao broker nas configurações para receber dados.",
      };
    return {
      kind: "error",
      title: "Erro de conexão com o broker",
      detail:
        connectionError || "Verifique a internet e as configurações MQTT.",
    };
  }
  if (recent)
    return {
      kind: "live",
      title: "Broker conectado — recebendo dados",
      detail: "Telemetria do ESP32 recebida normalmente.",
    };
  return {
    kind: "waiting",
    title: "Broker conectado — sem dados",
    detail:
      !lastReal &&
      Date.now() - connectedAt < TELEMETRY_TIMEOUT &&
      deviceStatus !== "offline"
        ? "Aguardando a primeira medição do ESP32."
        : "Nenhuma telemetria recente do ESP32. Verifique se a estação está ligada, conectada ao Wi-Fi e publicando no tópico correto.",
  };
}
function setStatus() {
  const recent =
    broker &&
    lastReal > 0 &&
    Date.now() - lastReal < TELEMETRY_TIMEOUT &&
    deviceStatus !== "offline";
  const status = $("device");
  status.className = "status";
  if (mode !== "real") {
    status.textContent =
      mode === "manual" ? "Demonstração manual" : "Simulação ativa";
  } else if (recent) {
    status.textContent = "ESP32 online";
    status.classList.add("live");
  } else {
    status.textContent = broker
      ? "ESP32 sem dados"
      : "ESP32: estado desconhecido";
  }
  $("brokerStatus").textContent = broker
    ? "Broker conectado"
    : connectionPhase === "connecting"
      ? "Conectando ao broker…"
      : "Broker desconectado";
  renderConnectionAlert(recent);
  $("updated").textContent = last
    ? "Última leitura: " + time(last)
    : "Aguardando leitura";
  $("mode").textContent =
    mode === "real" ? "Ativar simulação" : "Usar dados reais";
  return recent;
}
function renderConnectionAlert(recent) {
  const state = connectionState(recent);
  for (const prefix of ["connection", "mqttConnection"]) {
    const box = $(prefix + "Alert");
    box.hidden =
      prefix === "connection" && (mode !== "real" || state.kind === "live");
    box.dataset.state = state.kind;
    box.classList.toggle(
      "waiting",
      state.kind === "waiting" || state.kind === "idle",
    );
    if ($(prefix + "Title").textContent !== state.title)
      $(prefix + "Title").textContent = state.title;
    if ($(prefix + "Detail").textContent !== state.detail)
      $(prefix + "Detail").textContent = state.detail;
  }
}
function render() {
  const recent = setStatus();
  let highest = 0,
    unknown = 0;
  for (const s of specs) {
    const v = values[s.key],
      available = valid(v),
      risk = !available || (mode === "real" && !recent) ? "unknown" : s.risk(v);
    if (risk === "high") highest = 2;
    else if (risk === "attention") highest = Math.max(highest, 1);
    else if (risk === "unknown") unknown++;
    document.querySelectorAll(`[data-key="${s.key}"]`).forEach((card) => {
      card.dataset.risk = risk;
      card.querySelector("[data-value]").textContent = format(v);
      const pct = available
        ? clamp(((v - s.min) / (s.max - s.min)) * 100, 0, 100)
        : 0;
      card.querySelector(".meter i").style.width = pct + "%";
      card
        .querySelector(".meter")
        .setAttribute("aria-valuenow", String(Math.round(pct)));
      card.querySelector(".risk").textContent =
        risk === "unknown"
          ? available
            ? "Dado desatualizado"
            : "Sem leitura"
          : risk === "high"
            ? "Elevado · referência didática"
            : risk === "attention"
              ? "Atenção · referência didática"
              : "Faixa de referência";
    });
  }
  $("raw").textContent =
    "Valor bruto do gás: " +
    (valid(values.gasRaw) ? values.gasRaw : "não enviado");
  $("summary").textContent =
    mode === "real" && !recent
      ? "Sem telemetria recente"
      : highest === 2
        ? "Indicador elevado"
        : highest === 1
          ? "Indicador em atenção"
          : unknown
            ? "Leitura incompleta"
            : "Indicadores na faixa";
  $("summaryText").textContent =
    (mode === "real" ? "Dados MQTT. " : "Dados demonstrativos. ") +
    "Faixas ilustrativas; não representam segurança certificada.";
  renderChart();
}
function record(next, origin) {
  values = { ...blank(), ...next };
  source = origin;
  last = Date.now();
  if (origin === "mqtt") lastReal = last;
  history.push({ at: last, source: origin, ...values });
  history = history.slice(-150);
  write("eco_v2_history", history);
  render();
  renderHistory();
}
function renderChart() {
  const key = $("metricSelect").value,
    s = specs.find((x) => x.key === key);
  const rows = history.filter((r) => r.source === source).slice(-40);
  const numeric = rows.filter((r) => valid(r[key]));
  $("chartInfo").textContent =
    `${labels[source]} · ${rows.length} amostras recentes · ${s.unit}`;
  if (!numeric.length) {
    $("chart").textContent = "Aguardando medições para gerar o gráfico.";
    return;
  }
  const low = Math.min(s.min, ...numeric.map((r) => r[key])),
    high = Math.max(s.max, ...numeric.map((r) => r[key]));
  const W = 600,
    H = 220,
    x = (i) => 48 + (i * 530) / Math.max(1, rows.length - 1),
    y = (v) => 180 - ((v - low) / (high - low || 1)) * 150;
  let grid = "";
  for (let i = 0; i < 5; i++) {
    const v = low + ((high - low) * i) / 4,
      py = y(v);
    grid += `<line x1="48" x2="578" y1="${py}" y2="${py}" stroke="#39443a" stroke-dasharray="4 5"/><text x="40" y="${py + 4}" fill="#a4afa6" text-anchor="end" font-size="11">${Math.round(v)}</text>`;
  }
  let path = "",
    pen = false,
    points = "";
  rows.forEach((r, i) => {
    if (!valid(r[key])) {
      pen = false;
      return;
    }
    path += `${pen ? "L" : "M"}${x(i)},${y(r[key])} `;
    pen = true;
    points += `<circle cx="${x(i)}" cy="${y(r[key])}" r="3" fill="#e8c253"/>`;
  });
  const stamp = (t) => new Date(t).toLocaleTimeString("pt-BR");
  $("chart").innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Gráfico de ${s.label} das últimas amostras"><title>${s.label}</title>${grid}<path d="${path}" stroke="#e8c253" stroke-width="2.5" fill="none" stroke-linejoin="round"/>${points}<text x="48" y="207" fill="#a4afa6" font-size="11">${stamp(rows[0].at)}</text><text x="578" y="207" text-anchor="end" fill="#a4afa6" font-size="11">${stamp(rows.at(-1).at)}</text></svg>`;
}
function filtered() {
  return history.filter(
    (r) => $("filter").value === "all" || r.source === $("filter").value,
  );
}
function renderHistory() {
  const body = $("history");
  body.replaceChildren();
  const rows = filtered().slice().reverse();
  if (!rows.length) {
    const tr = body.insertRow();
    const td = tr.insertCell();
    td.colSpan = 6;
    td.textContent = "Nenhuma medição nesta seleção.";
    return;
  }
  for (const r of rows) {
    const tr = body.insertRow();
    for (const val of [
      time(r.at),
      labels[r.source],
      ...specs.map((s) => format(r[s.key])),
    ])
      tr.insertCell().textContent = val;
  }
}
function stopConnection() {
  const previous = client;
  client = null;
  if (previous) previous.end(true);
  broker = false;
  deviceStatus = null;
  lastReal = 0;
  connectionPhase = "idle";
  connectionError = "";
  connectedAt = 0;
}
function switchMode(next) {
  stopConnection();
  mode = next;
  source = next === "real" ? "mqtt" : next;
  values = blank();
  last = 0;
  $("mqttMessage").textContent = "Sem conexão MQTT.";
  if (next === "sim") {
    simulate();
  } else if (next === "manual") {
    record(manual, "manual");
  } else render();
}
function simulate() {
  if (mode !== "sim") return;
  simTick += 0.38;
  const wave = (base, amp, phase = 0) =>
    Math.round((base + Math.sin(simTick + phase) * amp) * 10) / 10;
  record(
    {
      temperatura: wave(28.5, 2),
      umidade: wave(68, 7, 1),
      indiceUV: wave(5.4, 3, 2),
      gas: wave(24, 16, 3),
      gasRaw: null,
    },
    "sim",
  );
}
function fillForm() {
  for (const key of Object.keys(example)) $(key).value = manual[key] ?? "";
}
function parsePayload(payload) {
  const d = JSON.parse(payload.toString());
  if (!d || typeof d !== "object" || Array.isArray(d))
    throw Error("JSON inválido");
  const pick = (keys, min, max) => {
    for (const k of keys) {
      if (Object.hasOwn(d, k)) {
        const v = d[k];
        if (v === null) return null;
        if (valid(v, min, max)) return v;
        throw Error("Valor inválido: " + k);
      }
    }
    return null;
  };
  const keys = [
    ["temperatura", "temperature", "temp"],
    ["umidade", "humidity", "hum"],
    ["indiceUV", "uv_index", "uv"],
    ["gas", "gasPct", "gas_percent", "gas_pct"],
  ];
  if (!keys.some((group) => group.some((k) => Object.hasOwn(d, k))))
    throw Error("Nenhum indicador compatível");
  return {
    temperatura: pick(keys[0], -50, 100),
    umidade: pick(keys[1], 0, 100),
    indiceUV: pick(keys[2], 0, 11),
    gas: pick(keys[3], 0, 100),
    gasRaw: pick(["gasRaw", "gas_raw", "mq2_raw", "raw"], 0, 4095),
  };
}
function connect() {
  const address = $("mqttBroker").value.trim(),
    topic = $("mqttTopic").value.trim(),
    status = $("mqttStatus").value.trim(),
    user = $("mqttUser").value.trim();
  let url;
  try {
    url = new URL(address);
    if (
      !["ws:", "wss:"].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password ||
      (location.protocol === "https:" && url.protocol !== "wss:")
    )
      throw Error();
    if (
      !topic ||
      /[+#]/.test(topic) ||
      (status && (/[+#]/.test(status) || status === topic))
    )
      throw Error();
  } catch {
    notify(
      "Informe broker WebSocket válido (WSS em HTTPS) e tópicos distintos, sem curingas.",
    );
    return;
  }
  if (!window.mqtt) {
    switchMode("real");
    connectionPhase = "error";
    connectionError = "Biblioteca MQTT indisponível. Confira a internet.";
    $("mqttMessage").textContent = connectionError;
    render();
    notify(connectionError);
    return;
  }
  switchMode("real");
  write("eco_v2_mqtt", { broker: address, topic, status, user });
  $("mqttMessage").textContent = "Conectando…";
  connectionPhase = "connecting";
  render();
  try {
    const c = window.mqtt.connect(address, {
      clientId: "eco-web-" + Math.random().toString(16).slice(2),
      clean: true,
      connectTimeout: 10000,
      reconnectPeriod: 3000,
      username: user || undefined,
      password: $("mqttPass").value || undefined,
    });
    client = c;
    const current = () => client === c;
    const disconnected = (message) => {
      if (!current()) return;
      broker = false;
      lastReal = 0;
      deviceStatus = null;
      connectionPhase = "error";
      connectionError = message;
      $("mqttMessage").textContent = message;
      render();
    };
    c.on("connect", () => {
      if (!current()) return;
      broker = true;
      lastReal = 0;
      deviceStatus = null;
      connectedAt = Date.now();
      connectionPhase = "connected";
      connectionError = "";
      $("mqttMessage").textContent = "Broker conectado. Aguardando telemetria.";
      c.subscribe(
        status ? [topic, status] : [topic],
        { qos: 0 },
        (err, grants) => {
          if (current() && (err || grants?.some((g) => g.qos === 128)))
            $("mqttMessage").textContent = "Falha na assinatura MQTT.";
        },
      );
      render();
    });
    c.on("message", (received, payload, packet) => {
      if (!current() || !broker) return;
      if (status && received === status) {
        const text = payload.toString().trim();
        if (["online", "offline"].includes(text)) {
          deviceStatus = text;
          render();
        }
        return;
      }
      if (received !== topic || packet?.retain) return;
      try {
        const next = parsePayload(payload);
        deviceStatus = "online";
        record(next, "mqtt");
        $("mqttMessage").textContent = "Telemetria recebida em " + topic;
      } catch (e) {
        $("mqttMessage").textContent = "Mensagem rejeitada: " + e.message;
      }
    });
    c.on("reconnect", () =>
      disconnected("Falha de conexão. Tentando reconectar ao broker…"),
    );
    c.on("close", () => disconnected("Conexão encerrada."));
    c.on("offline", () => disconnected("Broker offline."));
    c.on("error", (e) => {
      if (current()) disconnected("Erro MQTT: " + e.message);
    });
  } catch (e) {
    connectionPhase = "error";
    connectionError = "Falha ao conectar: " + e.message;
    $("mqttMessage").textContent = connectionError;
    render();
  }
}
$("manualForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const next = {};
  for (const k of Object.keys(example)) {
    const input = $(k);
    next[k] = input.value === "" ? null : Number(input.value);
  }
  if (
    !valid(next.temperatura, -50, 100) ||
    !valid(next.umidade, 0, 100) ||
    !valid(next.indiceUV, 0, 11) ||
    !valid(next.gas, 0, 100) ||
    (next.gasRaw !== null && !valid(next.gasRaw, 0, 4095))
  ) {
    notify("Confira os limites dos sensores.");
    return;
  }
  manual = next;
  write("eco_v2_manual", manual);
  switchMode("manual");
  location.hash = "dados";
  notify("Leituras demonstrativas salvas.");
});
$("defaults").onclick = () => {
  manual = { ...example };
  write("eco_v2_manual", manual);
  fillForm();
  switchMode("manual");
  notify("Exemplo restaurado.");
};
$("simulate").onclick = () => {
  switchMode("sim");
  location.hash = "inicio";
};
$("mode").onclick = () => {
  if (mode === "real") switchMode("sim");
  else {
    switchMode("real");
    location.hash = "config";
  }
};
$("mqttForm").onsubmit = (e) => {
  e.preventDefault();
  connect();
};
$("disconnect").onclick = () => {
  switchMode("real");
  notify("MQTT desconectado. Ative a simulação se desejar.");
};
$("metricSelect").onchange = renderChart;
$("filter").onchange = renderHistory;
$("clear").onclick = () => {
  if (confirm("Apagar todos os registros locais, inclusive os simulados?")) {
    history = [];
    write("eco_v2_history", history);
    renderHistory();
    renderChart();
  }
};
$("export").onclick = () => {
  const rows = [
    ["data", "origem", "temperatura", "umidade", "indiceUV", "gas", "gasRaw"],
    ...filtered().map((r) => [
      new Date(r.at).toISOString(),
      r.source,
      r.temperatura,
      r.umidade,
      r.indiceUV,
      r.gas,
      r.gasRaw,
    ]),
  ];
  const blob = new Blob([rows.map((r) => r.join(";")).join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "ecomonitor-historico.csv";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const slides = [...document.querySelectorAll(".slide")];
let slideIndex = 0,
  paused = matchMedia("(prefers-reduced-motion: reduce)").matches,
  hover = false,
  focused = false,
  swipe = null;
slides.forEach((_, i) => {
  const b = document.createElement("button");
  b.setAttribute("aria-label", "Destaque " + (i + 1));
  b.onclick = () => showSlide(i);
  $("dots").append(b);
});
function showSlide(i) {
  slideIndex = (i + slides.length) % slides.length;
  slides.forEach((s, n) => {
    s.classList.toggle("active", n === slideIndex);
    s.inert = n !== slideIndex;
    s.setAttribute("aria-hidden", String(n !== slideIndex));
  });
  [...$("dots").children].forEach((b, n) => {
    b.classList.toggle("active", n === slideIndex);
    b.setAttribute("aria-pressed", String(n === slideIndex));
  });
}
$("prev").onclick = () => showSlide(slideIndex - 1);
$("next").onclick = () => showSlide(slideIndex + 1);
$("carousel").addEventListener("mouseenter", () => (hover = true));
$("carousel").addEventListener("mouseleave", () => (hover = false));
$("carousel").addEventListener("focusin", () => (focused = true));
$("carousel").addEventListener("focusout", (e) => {
  focused = $("carousel").contains(e.relatedTarget);
});
$("carousel").addEventListener(
  "touchstart",
  (e) => (swipe = e.changedTouches[0].clientX),
  { passive: true },
);
$("carousel").addEventListener(
  "touchend",
  (e) => {
    if (swipe !== null) {
      const dx = e.changedTouches[0].clientX - swipe;
      if (Math.abs(dx) > 45) showSlide(slideIndex + (dx < 0 ? 1 : -1));
      swipe = null;
    }
  },
  { passive: true },
);
const conf = { ...configDefault, ...read("eco_v2_mqtt", {}) };
$("mqttBroker").value = conf.broker;
$("mqttTopic").value = conf.topic;
$("mqttStatus").value = conf.status;
$("mqttUser").value = conf.user;
makeCards();
fillForm();
showSlide(0);
route();
simulate();
setInterval(simulate, 1000);
setInterval(() => {
  if (mode === "real") render();
}, 1000);
setInterval(() => {
  if (!paused && !hover && !focused && !document.hidden && !$("inicio").hidden)
    showSlide(slideIndex + 1);
}, 6500);

// Preferência de aparência independente do modo MQTT.
(function initTheme() {
  const root = document.documentElement,
    button = $("themeToggle"),
    label = $("themeLabel");
  const media = matchMedia("(prefers-color-scheme: light)");
  let timer;
  function apply(theme, animate = false) {
    if (animate) {
      root.classList.add("theme-changing");
      clearTimeout(timer);
    }
    root.dataset.theme = theme;
    const light = theme === "light";
    button.setAttribute("aria-pressed", String(light));
    button.setAttribute(
      "aria-label",
      light ? "Ativar tema escuro" : "Ativar tema claro",
    );
    button.title = light ? "Ativar tema escuro" : "Ativar tema claro";
    label.textContent = light ? "Tema escuro" : "Tema claro";
    document.querySelector('meta[name="theme-color"]').content = light
      ? "#f5f6f0"
      : "#0c0f0e";
    if (animate)
      timer = setTimeout(() => root.classList.remove("theme-changing"), 360);
  }
  apply(root.dataset.theme === "light" ? "light" : "dark");
  button.addEventListener("click", () => {
    const theme = root.dataset.theme === "light" ? "dark" : "light";
    apply(theme, true);
    try {
      localStorage.setItem("eco_theme", theme);
    } catch {}
  });
  media.addEventListener("change", (e) => {
    try {
      if (localStorage.getItem("eco_theme")) return;
    } catch {}
    apply(e.matches ? "light" : "dark", true);
  });
})();
