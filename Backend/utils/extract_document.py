import sys
import os
import io
import re
import json
import base64


def compress_image_to_data_url(pil_img, max_dim=960, quality=78):
    from PIL import Image
    img = pil_img
    if img.mode in ("RGBA", "LA") or (img.mode == "P" and "transparency" in img.info):
        bg = Image.new("RGB", img.size, (255, 255, 255))
        rgba = img.convert("RGBA")
        bg.paste(rgba, mask=rgba.split()[3])
        img = bg
    elif img.mode != "RGB":
        img = img.convert("RGB")

    w, h = img.size
    if max(w, h) > max_dim:
        scale = max_dim / float(max(w, h))
        img = img.resize((max(1, int(w * scale)), max(1, int(h * scale))), Image.LANCZOS)

    buf = io.BytesIO()
    img.save(buf, format="JPEG", quality=quality, optimize=True)
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    return f"data:image/jpeg;base64,{b64}", img.size[0], img.size[1]


def is_meaningful_image(pil_img):
    from PIL import ImageStat
    w, h = pil_img.size
    if w < 80 or h < 80:
        return False
    aspect = max(w / max(h, 1), h / max(w, 1))
    if aspect > 9.0:
        return False
    rgb = pil_img.convert("RGB")
    stat = ImageStat.Stat(rgb)
    # Reject blank / nearly solid color strips
    if max(stat.stddev) < 5.0:
        return False
    return True


def is_noise_line(line):
    stripped = line.strip()
    if not stripped:
        return True
    if re.match(r"^(page\s*)?\d+(\s*(of|/)\s*\d+)?$", stripped, re.I):
        return True
    if re.match(r"^[-_=*•·\s]{3,}$", stripped):
        return True
    return False


def analyze_content_signals(text, image_count=0):
    lines = [l.strip() for l in (text or "").splitlines() if l.strip()]
    numerical_count = 0
    theory_count = 0

    unit_pat = re.compile(
        r"\b\d+(?:\.\d+)?\s*(?:kg|g|mg|m/s|km/h|m|cm|mm|km|s|ms|min|hr|hrs|hours?|v|mv|kv|a|ma|ohm|ohms|ω|w|kw|mw|j|kj|hz|khz|mhz|ghz|pa|kpa|mpa|n|kn|mol|k|°c|c|f|eth|gwei|wei|inr|rs|%|percent|bytes|kb|mb|gb|bits?)\b",
        re.I
    )
    formula_pat = re.compile(r"[A-Za-z][A-Za-z0-9_()\s]{0,24}\s*=\s*[-+*/^()0-9A-Za-z_.\s]{2,}")
    solve_pat = re.compile(r"\b(calculate|compute|find|determine|solve|evaluate|derive|numerical|sum|problem|example\s*\d+)\b", re.I)

    for line in lines:
        if is_noise_line(line):
            continue
        has_num = bool(unit_pat.search(line) or formula_pat.search(line) or (solve_pat.search(line) and re.search(r"\d", line)))
        if has_num:
            numerical_count += 1
        elif len(line.split()) >= 6:
            theory_count += 1

    return {
        "theoryCount": theory_count,
        "numericalCount": numerical_count,
        "imageCount": image_count,
    }


def extract_pdf(file_path):
    import fitz
    from PIL import Image

    doc = fitz.open(file_path)
    pages_text = []
    images = []
    seen_xrefs = set()
    max_images = 10

    caption_pat = re.compile(r"^(fig(?:ure)?|diagram|chart|graph|table|numerical|problem|example|circuit|schema)\b", re.I)

    for page_idx, page in enumerate(doc):
        page_num = page_idx + 1
        blocks = page.get_text("blocks") or []
        # Sort top-to-bottom, left-to-right
        text_blocks = [b for b in blocks if len(b) >= 5 and isinstance(b[4], str) and b[4].strip()]
        text_blocks.sort(key=lambda b: (round(b[1] / 12) * 12, b[0]))

        page_lines = []
        block_entries = []
        for b in text_blocks:
            cleaned_block = "\n".join(
                l.strip() for l in b[4].splitlines() if l.strip() and not is_noise_line(l)
            )
            if cleaned_block:
                page_lines.append(cleaned_block)
                block_entries.append((b[0], b[1], b[2], b[3], cleaned_block))

        page_joined = "\n".join(page_lines).strip()
        if page_joined:
            pages_text.append(page_joined)

        # Extract embedded raster images from this page
        page_img_added = False
        for img_info in page.get_images(full=True):
            if len(images) >= max_images:
                break
            xref = img_info[0]
            if xref in seen_xrefs:
                continue
            seen_xrefs.add(xref)
            try:
                base_img = doc.extract_image(xref)
                raw_bytes = base_img.get("image")
                if not raw_bytes:
                    continue
                pil_img = Image.open(io.BytesIO(raw_bytes))
                if not is_meaningful_image(pil_img):
                    continue

                data_url, w, h = compress_image_to_data_url(pil_img)

                # Locate nearby caption/context on the page
                caption = ""
                context_parts = []
                rects = page.get_image_rects(xref)
                if rects and block_entries:
                    r = rects[0]
                    for bx0, by0, bx1, by1, btext in block_entries:
                        dist = min(abs(by0 - r.y1), abs(r.y0 - by1))
                        if dist < 140 or (by0 >= r.y0 - 60 and by1 <= r.y1 + 60):
                            if not caption and caption_pat.search(btext):
                                caption = btext[:220]
                            context_parts.append(btext)
                if not caption:
                    for _, _, _, _, btext in block_entries:
                        if caption_pat.search(btext):
                            caption = btext[:220]
                            break
                if not context_parts and page_joined:
                    context_parts.append(page_joined[:450])

                images.append({
                    "id": f"img_{len(images) + 1}",
                    "page": page_num,
                    "width": w,
                    "height": h,
                    "caption": caption or f"Figure from Page {page_num}",
                    "context": " ".join(context_parts)[:500],
                    "source": "embedded",
                    "dataUrl": data_url,
                })
                page_img_added = True
            except Exception:
                continue

        # If page is scanned (very little text) or contains complex vector drawings/diagrams
        # without an extracted raster image, render a crisp page snapshot for visual/OCR analysis
        if len(images) < max_images and not page_img_added:
            drawings_count = len(page.get_drawings() or [])
            is_scanned_or_diagram = len(page_joined) < 40 or drawings_count >= 14
            if is_scanned_or_diagram:
                try:
                    pix = page.get_pixmap(dpi=145, alpha=False)
                    pil_page = Image.open(io.BytesIO(pix.tobytes("png")))
                    if is_meaningful_image(pil_page):
                        data_url, w, h = compress_image_to_data_url(pil_page, max_dim=1024, quality=76)
                        images.append({
                            "id": f"img_{len(images) + 1}",
                            "page": page_num,
                            "width": w,
                            "height": h,
                            "caption": f"Page {page_num} Diagram / Numerical Snapshot",
                            "context": page_joined[:500] if page_joined else f"Visual page {page_num} content",
                            "source": "page_render",
                            "dataUrl": data_url,
                        })
                except Exception:
                    pass

    total_pages = len(doc)
    doc.close()

    full_text = "\n\n".join(pages_text)
    if not full_text.strip() and images:
        full_text = (
            f"Scanned or visual PDF document ({total_pages} page(s), {len(images)} visual figure(s) extracted). "
            "Analyze the extracted page snapshots and embedded diagrams to generate subject-accurate questions and numericals."
        )

    return {
        "success": True,
        "text": full_text,
        "pages": total_pages,
        "images": images,
        "analysis": analyze_content_signals(full_text, len(images)),
    }


def extract_docx(file_path):
    import docx
    from PIL import Image

    doc = docx.Document(file_path)
    chunks = []
    for p in doc.paragraphs:
        t = p.text.strip()
        if t and not is_noise_line(t):
            chunks.append(t)

    # Extract tables (important for formulas, numerical data, comparisons)
    for table in doc.tables:
        for row in table.rows:
            cells = [c.text.strip().replace("\n", " ") for c in row.cells]
            non_empty = [c for c in cells if c]
            if non_empty:
                chunks.append(" | ".join(non_empty))

    images = []
    max_images = 10
    try:
        for rel in doc.part.rels.values():
            if len(images) >= max_images:
                break
            if "image" in (rel.reltype or "").lower() or (
                hasattr(rel, "target_part") and getattr(rel.target_part, "content_type", "").startswith("image/")
            ):
                try:
                    raw_bytes = rel.target_part.blob
                    pil_img = Image.open(io.BytesIO(raw_bytes))
                    if not is_meaningful_image(pil_img):
                        continue
                    data_url, w, h = compress_image_to_data_url(pil_img)
                    images.append({
                        "id": f"img_{len(images) + 1}",
                        "page": 1,
                        "width": w,
                        "height": h,
                        "caption": f"Embedded Figure {len(images) + 1}",
                        "context": " ".join(chunks[:6])[:400],
                        "source": "embedded",
                        "dataUrl": data_url,
                    })
                except Exception:
                    continue
    except Exception:
        pass

    full_text = "\n\n".join(chunks)
    if not full_text.strip() and images:
        full_text = f"Visual Word document with {len(images)} embedded figure(s)."

    return {
        "success": True,
        "text": full_text,
        "paragraphs": len(chunks),
        "pages": max(1, len(chunks) // 18 + 1),
        "images": images,
        "analysis": analyze_content_signals(full_text, len(images)),
    }


def extract_excel(file_path):
    ext = os.path.splitext(file_path)[1].lower()
    rows = []

    if ext == ".xlsx":
        import zipfile
        import xml.etree.ElementTree as ET
        import csv

        with zipfile.ZipFile(file_path, "r") as z:
            shared_strings = []
            if "xl/sharedStrings.xml" in z.namelist():
                root = ET.fromstring(z.read("xl/sharedStrings.xml"))
                for si in root.findall(".//{http://schemas.openxmlformats.org/spreadsheetml/2006/main}si"):
                    parts = [t.text or "" for t in si.findall(".//{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")]
                    shared_strings.append("".join(parts))

            sheet_names = sorted(
                n for n in z.namelist()
                if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")
            )
            ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"

            def col_to_idx(ref):
                letters = "".join(ch for ch in ref if ch.isalpha()).upper()
                idx = 0
                for ch in letters:
                    idx = idx * 26 + (ord(ch) - ord("A") + 1)
                return max(0, idx - 1)

            for sname in sheet_names[:1]:
                sroot = ET.fromstring(z.read(sname))
                for row_el in sroot.findall(f".//{ns}row"):
                    row_vals = {}
                    max_c = 0
                    for c_el in row_el.findall(f"{ns}c"):
                        ref = c_el.attrib.get("r", "")
                        c_idx = col_to_idx(ref) if ref else max_c
                        max_c = max(max_c, c_idx + 1)
                        ctype = c_el.attrib.get("t", "")
                        val = ""
                        if ctype == "s":
                            v_el = c_el.find(f"{ns}v")
                            if v_el is not None and v_el.text is not None:
                                s_idx = int(v_el.text)
                                val = shared_strings[s_idx] if 0 <= s_idx < len(shared_strings) else ""
                        elif ctype == "inlineStr":
                            t_els = c_el.findall(f".//{ns}t")
                            val = "".join(t.text or "" for t in t_els)
                        else:
                            v_el = c_el.find(f"{ns}v")
                            if v_el is not None and v_el.text is not None:
                                val = v_el.text
                        row_vals[c_idx] = str(val).strip()
                    if row_vals:
                        row_list = [row_vals.get(i, "") for i in range(max_c)]
                        if any(cell != "" for cell in row_list):
                            rows.append(row_list)
    else:
        import pandas as pd
        df = pd.read_excel(file_path)
        headers = [str(c) for c in df.columns.tolist()]
        rows.append(headers)
        for _, r in df.iterrows():
            rows.append(["" if pd.isna(v) else str(v).strip() for v in r.tolist()])

    import csv
    out = io.StringIO()
    writer = csv.writer(out)
    for r in rows:
        writer.writerow(r)
    csv_text = out.getvalue()

    return {
        "success": True,
        "text": csv_text,
        "rows": rows,
        "pages": 1,
        "images": [],
        "analysis": analyze_content_signals(csv_text, 0),
    }


def extract_text(file_path):
    if not os.path.exists(file_path):
        return {"error": f"File not found: {file_path}"}

    ext = os.path.splitext(file_path)[1].lower()

    try:
        if ext == ".pdf":
            return extract_pdf(file_path)
        elif ext in [".docx", ".doc"]:
            return extract_docx(file_path)
        elif ext in [".xlsx", ".xls"]:
            return extract_excel(file_path)
        elif ext in [".txt", ".md", ".text", ".csv", ".tsv", ".json"]:
            with open(file_path, "r", encoding="utf-8", errors="ignore") as f:
                full_text = f.read()
            return {
                "success": True,
                "text": full_text,
                "pages": 1,
                "images": [],
                "analysis": analyze_content_signals(full_text, 0),
            }
        else:
            return {"error": f"Unsupported file extension: {ext}"}
    except Exception as e:
        return {"error": str(e)}


if __name__ == "__main__":
    if len(sys.argv) < 2:
        print(json.dumps({"error": "No file path provided"}))
        sys.exit(1)

    path = sys.argv[1]
    res = extract_text(path)
    print(json.dumps(res))
