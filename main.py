import eel
import serial
import serial.tools.list_ports
import time
import math
import random
import csv
from datetime import datetime
import threading

eel.init("web")

BAUD_RATE = 115200

ser = None
current_port = None
demo_mode = True
port_lock = threading.Lock()
t = 0
recording = False
recorded_data = []

def init_connection():
    global serial_conn, demo_mode
    port = "/dev/cu.ESP32_EMG_Test"

    if port is None:
        print("⚠️ No candidate port found for ESP32")
        print("➡️ Running in DEMO MODE (no ESP32)")
        demo_mode = True
        return

    try:
        serial_conn = serial.serialposix.Serial(port, 115200, timeout=1)
        print(f"✅ Connected to ESP32 at {port}")
        demo_mode = False
    except Exception as e:
        print(f"⚠️ Failed to connect: {e}")
        print("➡️ Switching to DEMO MODE")
        demo_mode = True

init_connection()


# --------------------------
# DEMO MODE EMG GENERATOR
# --------------------------
def generate_dummy_emg():
    """
    Produces a fake EMG waveform:
    - Sine wave 0–4095 range
    - Random noise spikes
    """
    global t
    t += 1

    # Basic sine wave (0–4095)
    sine = 2048 + 1500 * math.sin(t * 0.1)

    # Noise (small variations)
    noise = random.randint(-120, 120)

    value = int(max(0, min(4095, sine + noise)))
    return value


# --------------------------
# JS: get_emg_data()
# --------------------------
@eel.expose
def get_emg_data():
    global serial_conn, demo_mode

    if demo_mode:
        v = generate_dummy_emg()
        print("[DEMO]", v)
        return v

    if serial_conn and serial_conn.in_waiting:
        try:
            line = serial_conn.readline().decode().strip()
            print("[ESP32 RAW]", repr(line))     # <------ add this
            return int(line)
        except Exception as e:
            print("[PARSE ERROR]", e)
            return None

    return None


# --------------------------
# JS: send_command()
# --------------------------
@eel.expose
def send_command(cmd):
    global serial_conn, demo_mode
    if demo_mode:
        print(f"[DEMO] Ignoring command: {cmd}")
        return

    if serial_conn:
        serial_conn.write((cmd + "\n").encode())


# --------------------------
# Start Eel
# --------------------------
eel.start("index.html", size=(900, 600))