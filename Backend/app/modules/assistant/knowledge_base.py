import math
import unicodedata
from collections import Counter

import regex

CURATED_NURSERY_SOURCES = (
    {
        "id": "iihr-protray-raising",
        "source_name": "ICAR-IIHR Vegetable Seedling Raising & Pro-Tray Guidelines",
        "source_url": "https://www.iihr.res.in/",
        "text": (
            "Pro-tray vegetable seedlings such as tomato, chilli, capsicum, and brinjal grow best in sterilized cocopeat, "
            "vermiculite, and perlite root media blended in a 3:1:1 ratio with electrical conductivity below 0.5 dS/m. "
            "Sow one seed per cell at 0.5 to 1.0 cm depth, maintain uniform moisture without waterlogging, and move trays "
            "into insect-proof shade-net or naturally ventilated polyhouses to prevent whitefly-transmitted viral infection."
        ),
    },
    {
        "id": "iihr-damping-off-hygiene",
        "source_name": "ICAR-IIHR Nursery Hygiene and Damping-Off Prevention",
        "source_url": "https://www.iihr.res.in/",
        "text": (
            "Pre- and post-emergence damping-off in nursery trays caused by Pythium and Rhizoctonia is triggered by excess moisture, "
            "poor drainage, and reused unwashed plug trays. Wash reused trays and sanitize benches before sowing, avoid over-watering "
            "late in the evening, ensure air circulation across sections, and isolate symptomatic trays immediately before physical inspection."
        ),
    },
    {
        "id": "tnau-seedling-hardening",
        "source_name": "TNAU Agritech Portal — Protected Nursery Hardening & Dispatch",
        "source_url": "https://agritech.tnau.ac.in/horticulture/horti_vegetables_nursery.html",
        "text": (
            "Gradual hardening during the final 5 to 7 days before transplanting strengthens stems and cuticle thickness. "
            "Reduce irrigation frequency slightly without inducing wilting and expose seedlings to higher natural light levels "
            "before dispatch. Healthy vegetable plugs are ready for transplant around 21 to 35 days with 4 to 5 true leaves and white active roots."
        ),
    },
    {
        "id": "nhb-model-nursery",
        "source_name": "National Horticulture Board — Model Nursery Stock & Labelling Practices",
        "source_url": "https://nhb.gov.in/",
        "text": (
            "Commercial nurseries should maintain lot-level traceability linking mother plants or certified seed lots to growing trays, "
            "record sowing dates, germination percentages, variety identity, and cull weak or off-type seedlings before packing and farmer delivery."
        ),
    },
    {
        "id": "fao-germination-care",
        "source_name": "FAO Good Agricultural Practices — Seed Storage & Germination Testing",
        "source_url": "https://www.fao.org/agriculture/",
        "text": (
            "Store orthodox vegetable seeds in cool, dry, sealed containers to slow loss of vigour and germination percentage. "
            "Set low-stock reorder thresholds well ahead of sowing windows, track seed expiry dates per lot, and run small paper-towel "
            "or tray germination checks on older lots before committing full polyhouse bench space."
        ),
    },
    {
        "id": "dppqs-clean-nursery",
        "source_name": "DPPQS — Clean Nursery Sanitation & Irrigation Water Quality",
        "source_url": "https://ppqs.gov.in/",
        "text": (
            "Irrigation lines, emitters, and micro-sprinklers should deliver clean low-salinity water to avoid salt buildup in small plug cells. "
            "Flush lateral lines periodically, keep seedling benches raised off bare soil, and control weeds around shade nets to cut pest carryover."
        ),
    },
)

KB_ALIASES = {
    "damping": {"pythium", "rhizoctonia", "rot", "wilt", "fungal", "moisture"},
    "cocopeat": {"media", "substrate", "perlight", "vermiculite", "protray", "tray"},
    "hardening": {"ready", "transplant", "dispatch", "sunlight", "irrigation"},
    "seed": {"seeds", "germination", "storage", "expiry", "vigour", "lot"},
    "trays": {"tray", "protray", "cell", "plug", "sanitize"},
    "water": {"irrigation", "moisture", "salinity", "emitter", "drip", "watering"},
    "నీరు": {"water", "irrigation", "moisture", "drip"},
    "నారు": {"seedling", "seedlings", "tray", "nursery", "hardening"},
    "విత్తనాలు": {"seed", "seeds", "germination", "storage"},
    "नर्सरी": {"nursery", "seedling", "tray", "hardening"},
    "बीज": {"seed", "seeds", "germination", "storage"},
    "सिंचाई": {"water", "irrigation", "moisture", "drip"},
}


def _tokenize_kb(text: str) -> list[str]:
    norm = unicodedata.normalize("NFC", text).casefold()
    tokens = [
        unicodedata.normalize("NFC", t)
        for t in regex.findall(r"[\p{L}\p{M}\p{N}]+", norm)
        if len(t) > 1
    ]
    expanded = list(tokens)
    for t in tokens:
        expanded.extend(KB_ALIASES.get(t, ()))
    return expanded


def _build_chunks() -> list[dict]:
    chunks: list[dict] = []
    for entry in CURATED_NURSERY_SOURCES:
        words = entry["text"].split()
        window = 55
        step = 40
        if len(words) <= window:
            chunks.append(
                {
                    "chunk_id": f"{entry['id']}-0",
                    "source_name": entry["source_name"],
                    "source_url": entry["source_url"],
                    "content": entry["text"],
                    "tokens": _tokenize_kb(f"{entry['source_name']} {entry['text']}"),
                }
            )
            continue
        idx = 0
        part = 0
        while idx < len(words):
            piece = " ".join(words[idx : idx + window])
            chunks.append(
                {
                    "chunk_id": f"{entry['id']}-{part}",
                    "source_name": entry["source_name"],
                    "source_url": entry["source_url"],
                    "content": piece,
                    "tokens": _tokenize_kb(f"{entry['source_name']} {piece}"),
                }
            )
            if idx + window >= len(words):
                break
            idx += step
            part += 1
    return chunks


_KB_CHUNKS = _build_chunks()
_DOC_COUNT = len(_KB_CHUNKS)
_IDF: dict[str, float] = {}
for _term in {t for ch in _KB_CHUNKS for t in ch["tokens"]}:
    df = sum(1 for ch in _KB_CHUNKS if _term in ch["tokens"])
    _IDF[_term] = math.log((1.0 + _DOC_COUNT) / (1.0 + df)) + 1.0


def _tfidf_vector(tokens: list[str]) -> dict[str, float]:
    counts = Counter(tokens)
    total = len(tokens) or 1
    vec = {term: (count / total) * _IDF.get(term, 1.0) for term, count in counts.items()}
    norm = math.sqrt(sum(v * v for v in vec.values())) or 1.0
    return {term: val / norm for term, val in vec.items()}


for _chunk in _KB_CHUNKS:
    _chunk["vec"] = _tfidf_vector(_chunk["tokens"])


def retrieve_kb_chunks(question: str, top_k: int = 4) -> list[dict]:
    q_tokens = _tokenize_kb(question)
    if not q_tokens:
        return []
    q_vec = _tfidf_vector(q_tokens)
    q_set = set(q_tokens)
    scored: list[tuple[float, dict]] = []
    for chunk in _KB_CHUNKS:
        cosine = sum(q_vec.get(term, 0.0) * chunk["vec"].get(term, 0.0) for term in q_set)
        if cosine > 0.02:
            scored.append((cosine, chunk))
    scored.sort(key=lambda item: (-item[0], item[1]["chunk_id"]))
    return [
        {
            "chunk_id": chunk["chunk_id"],
            "source_name": chunk["source_name"],
            "source_url": chunk["source_url"],
            "score": round(score, 4),
            "content": chunk["content"],
        }
        for score, chunk in scored[:top_k]
    ]
