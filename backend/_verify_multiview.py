import os, requests, io, time, sys, traceback
from PIL import Image, ImageDraw

BASE = "http://localhost:8000/api/v1"
EMAIL = os.environ.get("WEB3D_TEST_EMAIL", "")
PASSWORD = os.environ.get("WEB3D_TEST_PASSWORD", "")
if not EMAIL or not PASSWORD:
    raise SystemExit("Set WEB3D_TEST_EMAIL and WEB3D_TEST_PASSWORD")
LOG = "/tmp/verify.log"

def log(*a):
    s = " ".join(str(x) for x in a)
    print(s, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(s + "\n")

try:
    # 1. login
    r = requests.post(f"{BASE}/auth/login", json={"email": EMAIL, "password": PASSWORD}, timeout=30)
    log("LOGIN", r.status_code, r.text[:200])
    token = r.json().get("access_token")
    if not token:
        log("NO TOKEN"); sys.exit(1)
    H = {"Authorization": f"Bearer {token}"}

    # 2. build view images
    views = ["front", "left", "right", "back", "top", "bottom", "left_front", "right_front"]
    colors = {
        "front": (220, 60, 60), "left": (60, 220, 60), "right": (60, 60, 220),
        "back": (220, 220, 60), "top": (220, 60, 220), "bottom": (60, 220, 220),
        "left_front": (160, 120, 40), "right_front": (120, 40, 160),
    }
    bufs = {}
    for v in views:
        img = Image.new("RGB", (512, 512), colors[v])
        d = ImageDraw.Draw(img)
        d.rectangle([180, 180, 332, 332], fill=(255, 255, 255))
        d.text((210, 245), v, fill=(0, 0, 0))
        b = io.BytesIO(); img.save(b, "PNG"); b.seek(0)
        bufs[v] = b.read()

    # 3. upload multi-view (hy-3d-3.1 pro)
    data = {"model_version": "hy-3d-3.1", "enable_pbr": "true"}
    files = {"file": ("front.png", bufs["front"], "image/png")}
    for v in ["left", "right", "back", "top", "bottom", "left_front", "right_front"]:
        files[f"multi_view_images[{v}]"] = (f"{v}.png", bufs[v], "image/png")

    r = requests.post(f"{BASE}/experimental/huggingface/upload", data=data, files=files, headers=H, timeout=60)
    log("UPLOAD", r.status_code, r.text[:500])
    res = r.json()
    task_id = res.get("task_id")
    if not task_id:
        log("NO TASK"); sys.exit(1)
    log("TASK_ID", task_id)

    # 4. poll
    for i in range(40):
        time.sleep(12)
        r = requests.get(f"{BASE}/experimental/task/{task_id}", headers=H, timeout=30)
        j = r.json()
        log(f"POLL#{i}", j.get("status"), j.get("progress"), j.get("message"))
        if j.get("status") in ("completed", "failed"):
            log("FINAL", j)
            break
    log("DONE")
except Exception as e:
    log("ERROR", traceback.format_exc())
