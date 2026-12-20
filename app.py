import base64
import io
import os

from flask import Flask, redirect, render_template, jsonify, request

# Flask server for the frontend and the optional server-side OCR fallback.

app = Flask(__name__, static_folder='static', template_folder='templates')


def _decode_data_url(data_url):
    if not isinstance(data_url, str) or ',' not in data_url:
        return None
    try:
        return base64.b64decode(data_url.split(',', 1)[1])
    except Exception:
        return None


@app.route('/')
def index():
    return render_template('index.html')


@app.route('/video')
def video_page():
    return render_template('video.html')


@app.route('/video.html')
def video_html():
    return redirect('/video')


# --- Image-processing placeholder APIs ---
# These return clear "not implemented" responses so the frontend can handle them gracefully.

@app.route('/api/ocr/detect', methods=['POST'])
def ocr_detect():
    payload = request.get_json(silent=True) or {}
    image = payload.get('image', '')
    if not isinstance(image, str) or ',' not in image:
        return jsonify({'error': 'No image data provided.', 'regions': []}), 400

    try:
        from PIL import Image
        import pytesseract
    except ImportError:
        return jsonify({
            'error': 'Server OCR is unavailable. pip install -r requirements.txt and install Tesseract.',
            'regions': []
        }), 501

    try:
        raw = base64.b64decode(image.split(',', 1)[1])
        img = Image.open(io.BytesIO(raw)).convert('RGB')
        data = pytesseract.image_to_data(img, config='--psm 11', output_type=pytesseract.Output.DICT)
        regions = []
        for i, text in enumerate(data.get('text', [])):
            text = str(text).strip()
            if not text:
                continue
            try:
                confidence = float(data['conf'][i])
            except (TypeError, ValueError, IndexError):
                confidence = 0.0
            width = int(data['width'][i])
            height = int(data['height'][i])
            # Keep borderline/special-char tokens; frontend will do final filtering.
            if width < 2 or height < 4:
                continue
            regions.append({
                'text': text,
                'left': int(data['left'][i]),
                'top': int(data['top'][i]),
                'width': width,
                'height': height,
                'confidence': confidence
            })
        return jsonify({'regions': regions})
    except Exception as exc:
        return jsonify({'error': 'OCR failed: %s' % exc, 'regions': []}), 500


@app.route('/api/upload', methods=['POST'])
def upload_placeholder():
    return jsonify({'error': 'Upload endpoint not implemented yet (Phase 3).'}), 501


@app.route('/api/image/remove-text', methods=['POST'])
def remove_text():
    payload = request.get_json(silent=True) or {}
    raw = _decode_data_url(payload.get('image', ''))
    if not raw:
        return jsonify({'error': 'No image data provided.'}), 400
    try:
        from PIL import Image
        import numpy as np
        import cv2
    except ImportError:
        return jsonify({'error': 'OpenCV/Pillow/numpy not installed.'}), 501

    try:
        img = Image.open(io.BytesIO(raw)).convert('RGB')
        arr = np.array(img)
        h, w = arr.shape[:2]
        mask = np.zeros((h, w), dtype=np.uint8)

        regions = payload.get('regions') or []
        single = payload.get('region')
        if single and isinstance(single, dict):
            regions = [single]
        if not regions:
            return jsonify({'error': 'No region provided.'}), 400

        pad = int(payload.get('pad', 2))
        for r in regions:
            x = int(float(r.get('left', 0))) - pad
            y = int(float(r.get('top', 0))) - pad
            rw = int(float(r.get('width', 0))) + pad * 2
            rh = int(float(r.get('height', 0))) + pad * 2
            x0 = max(0, x)
            y0 = max(0, y)
            x1 = min(w, x + rw)
            y1 = min(h, y + rh)
            if x1 > x0 and y1 > y0:
                mask[y0:y1, x0:x1] = 255

        if not np.any(mask):
            return jsonify({'error': 'Empty mask.'}), 400

        # Slightly dilate mask to cover anti-aliased edges.
        k = max(1, int(payload.get('dilate', 2)))
        kernel = np.ones((k * 2 + 1, k * 2 + 1), np.uint8)
        mask = cv2.dilate(mask, kernel, iterations=1)

        bgr = cv2.cvtColor(arr, cv2.COLOR_RGB2BGR)
        radius = float(payload.get('radius', 3))
        out = cv2.inpaint(bgr, mask, radius, cv2.INPAINT_TELEA)
        out = cv2.cvtColor(out, cv2.COLOR_BGR2RGB)

        buf = io.BytesIO()
        Image.fromarray(out).save(buf, format='PNG')
        data_url = 'data:image/png;base64,' + base64.b64encode(buf.getvalue()).decode('ascii')
        return jsonify({'image': data_url})
    except Exception as exc:
        return jsonify({'error': 'Inpaint failed: %s' % exc}), 500


@app.route('/api/image/enhance', methods=['POST'])
def enhance_placeholder():
    return jsonify({'error': 'Enhance endpoint not implemented yet (Phase 6).'}), 501


@app.route('/api/image/export', methods=['POST'])
def export_placeholder():
    return jsonify({'error': 'Export endpoint not implemented yet (Phase 3).'}), 501


if __name__ == '__main__':
    # debug=True for local development; disable in production
    port = int(os.environ.get('PORT', '8000'))
    app.run(host='127.0.0.1', port=port, debug=True)
