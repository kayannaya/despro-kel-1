// CONFIG
const POLL_INTERVAL_MS = 10;       // UI poll interval
const BUFFER_SIZE = 200;          // rolling window samples
const RMS_WINDOW = 100;           // samples for RMS
const EMA_ALPHA = 0.15;           // smoothing factor (0-1)
const PEAK_THRESHOLD = 2500;      // simple threshold for peak detection (tweak)
const PEAK_NEIGHBORHOOD = 3;      // require local max within +/- this many samples

// UI elements
const statusEl = document.getElementById("status");
const portEl = document.getElementById("portInfo");
const modeEl = document.getElementById("modeInfo");
const btnReconnect = document.getElementById("btnReconnect");
const btnStart = document.getElementById("btnStart");
const btnStop = document.getElementById("btnStop");
const btnSave = document.getElementById("btnSave");
document.getElementById("rmsWindow").innerText = RMS_WINDOW;

// CHART.JS SETUP
const ctx = document.getElementById("emgChart").getContext("2d");
const labels = Array(BUFFER_SIZE).fill("");

const rawData = Array(BUFFER_SIZE).fill(0);
const rmsData = Array(BUFFER_SIZE).fill(0);
const peakData = Array(BUFFER_SIZE).fill(null); // scatter points for peaks

const chart = new Chart(ctx, {
  type: "line",
  data: {
    labels: labels,
    datasets: [
      {
        label: "EMG (raw)",
        data: rawData,
        borderColor: "rgb(75,192,192)",
        borderWidth: 1,
        pointRadius: 0,
        tension: 0.15,
        yAxisID: 'y',
      },
      {
        label: "RMS envelope",
        data: rmsData,
        borderColor: "rgb(245, 174, 66)",
        borderWidth: 1,
        pointRadius: 0,
        tension: 0.25,
        yAxisID: 'y',
      },
      {
        label: "Peaks",
        type: "scatter",
        data: peakData,
        showLine: false,
        pointRadius: 4,
        backgroundColor: "rgb(255, 99, 132)",
        yAxisID: 'y',
      }
    ]
  },
  options: {
    animation: false,
    responsive: true,
    maintainAspectRatio: false,
    scales: {
      x: { display: false },
      y: {
        suggestedMin: 0,
        suggestedMax: 4095,
        ticks: { maxTicksLimit: 6 }
      }
    },
    plugins: {
      legend: { labels: { color: '#cfe8ff' } }
    }
  }
});

// STATE
let emaLast = null;
let buffer = []; // stores integers
let running = true; // UI loop running

// UTILITIES
function pushSample(v) {
  buffer.push(v);
  if (buffer.length > BUFFER_SIZE) buffer.shift();
}

function computeRMS(windowArr) {
  if (!windowArr.length) return 0;
  let sum = 0;
  for (let x of windowArr) sum += x * x;
  return Math.sqrt(sum / windowArr.length);
}

function detectPeaks(buf) {
  // naive local maxima + threshold
  const peaks = Array(BUFFER_SIZE).fill(null);
  for (let i = PEAK_NEIGHBORHOOD; i < buf.length - PEAK_NEIGHBORHOOD; i++) {
    const val = buf[i];
    if (val < PEAK_THRESHOLD) continue;
    let localMax = true;
    for (let j = i - PEAK_NEIGHBORHOOD; j <= i + PEAK_NEIGHBORHOOD; j++) {
      if (buf[j] > val) { localMax = false; break; }
    }
    if (localMax) peaks[i - Math.max(0, buf.length - BUFFER_SIZE)] = {x: i, y: val};
  }
  return peaks;
}

// UI FUNCTIONS
async function refreshConnectionInfo() {
  try {
    const info = await eel.get_connection_info()();
    if (info) {
      portEl.innerText = info.port || "—";
      modeEl.innerText = info.demo_mode ? "Demo Mode" : "ESP32";
      if (info.demo_mode) {
        statusEl.innerText = "🟡 Demo Mode (no serial)";
        statusEl.style.background = "#2b2f35";
      } else {
        statusEl.innerText = `🔵 Connected (${info.port})`;
        statusEl.style.background = "#0b2b1a";
      }
    }
  } catch (e) {
    statusEl.innerText = "🔴 UI error";
    console.error("connection info error", e);
  }
}

// BUTTON EVENTS
btnReconnect.onclick = async () => {
  statusEl.innerText = "⏳ Reconnecting...";
  try {
    const r = await eel.reconnect()();
    if (r && r.success) {
      statusEl.innerText = `🔵 Connected (${r.port})`;
    } else {
      statusEl.innerText = `🔴 ${r.message || 'Reconnect failed'}`;
    }
    await refreshConnectionInfo();
  } catch (e) {
    statusEl.innerText = "🔴 Reconnect error";
    console.error(e);
  }
};

btnStart.onclick = async () => {
  try {
    await eel.start_recording()();
    statusEl.innerText = "🔵 Recording...";
  } catch (e) { console.error(e); }
};

btnStop.onclick = async () => {
  try {
    await eel.stop_recording()();
    statusEl.innerText = "🔵 Recording stopped";
  } catch (e) { console.error(e); }
};

btnSave.onclick = async () => {
  try {
    const filename = await eel.save_data()();
    if (filename && filename !== "No data") {
      statusEl.innerText = `💾 Saved ${filename}`;
    } else {
      statusEl.innerText = `⚠️ Nothing to save`;
    }
  } catch (e) { console.error(e); }
};

// MAIN POLLING LOOP
async function pollLoop() {
  if (!running) return;
  try {
    const valueStr = await eel.get_emg_data()();
    const raw = parseInt(valueStr || "0");
    // EMA smoothing
    if (emaLast === null) emaLast = raw;
    emaLast = EMA_ALPHA * raw + (1 - EMA_ALPHA) * emaLast;
    const smoothed = Math.round(emaLast);

    // push into buffers
    pushSample(smoothed);

    // compute RMS using last RMS_WINDOW of raw buffer (not smoothed)
    const rawWindow = buffer.slice(Math.max(0, buffer.length - RMS_WINDOW));
    const rms = Math.round(computeRMS(rawWindow));

    // prepare arrays for chart
    // rotate arrays
    chart.data.datasets[0].data = buffer.slice().concat(Array(Math.max(0, BUFFER_SIZE - buffer.length)).fill(0)).slice(-BUFFER_SIZE);
    // RMS aligned to the end of the buffer
    const rmsArray = Array(BUFFER_SIZE - rawWindow.length).fill(0).concat(Array.from({length: rawWindow.length}, (_, i) => {
      const localWindow = buffer.slice(Math.max(0, buffer.length - RMS_WINDOW + i), buffer.length - rawWindow.length + i + 1);
      return Math.round(computeRMS(localWindow));
    }));
    chart.data.datasets[1].data = rmsArray.slice(-BUFFER_SIZE);

    // peaks
    const peakArr = detectPeaks(buffer);
    chart.data.datasets[2].data = peakArr;

    // autoscale y min/max: pick min/max of visible window with margin
    const visible = chart.data.datasets[0].data;
    const minV = Math.max(0, Math.min(...visible) - 150);
    const maxV = Math.min(4095, Math.max(...visible) + 150);
    chart.options.scales.y.min = minV;
    chart.options.scales.y.max = Math.max(maxV, 1000); // keep some headroom

    chart.update("none"); // minimal update (no animation)

  } catch (err) {
    // If Eel/serial fails, show reconnect suggestion
    console.error("Poll error:", err);
    statusEl.innerText = "🔴 Disconnected or error — click Reconnect";
  } finally {
    setTimeout(pollLoop, POLL_INTERVAL_MS);
  }
}

// INIT
(async function init() {
  await refreshConnectionInfo();
  pollLoop();
})();