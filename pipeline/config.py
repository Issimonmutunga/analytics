"""Shared configuration for the OSM Pulse Kenya pipeline."""

# (south, west, north, east)
CITIES = {
    "nairobi": {"name": "Nairobi", "bbox": (-1.45, 36.65, -1.15, 37.10)},
    "mombasa": {"name": "Mombasa", "bbox": (-4.12, 39.55, -3.90, 39.78)},
    "kisumu": {"name": "Kisumu", "bbox": (-0.16, 34.65, -0.03, 34.85)},
    "nakuru": {"name": "Nakuru", "bbox": (-0.36, 35.98, -0.22, 36.15)},
    "eldoret": {"name": "Eldoret", "bbox": (0.46, 35.22, 0.57, 35.33)},
}

# Snapshot dates. Births/closures are measured between consecutive snapshots.
SNAPSHOTS = [f"{y}-01-01" for y in range(2019, 2027)] + ["2026-12-01"]

H3_RES = 8  # ~0.74 km² hexagons, roughly a few city blocks

OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
]
USER_AGENT = "osm-pulse-kenya/0.1 (open-source OSM analytics prototype)"

BUSINESS_AMENITIES = (
    "restaurant|cafe|bar|pub|fast_food|nightclub|food_court|ice_cream|"
    "pharmacy|clinic|doctors|dentist|bank|bureau_de_change|mobile_money_agent|"
    "money_transfer|fuel|car_wash|internet_cafe|veterinary"
)

# Business groups shown in the UI. Order matters (index used in output).
GROUPS = [
    {"id": "food", "label": "Food & Drink", "color": "#E4572E"},
    {"id": "nightlife", "label": "Bars & Nightlife", "color": "#A23B72"},
    {"id": "grocery", "label": "Groceries & Daily Needs", "color": "#2E9E6B"},
    {"id": "health", "label": "Health & Pharmacy", "color": "#2D7DD2"},
    {"id": "finance", "label": "Banking & Mobile Money", "color": "#F2A541"},
    {"id": "auto", "label": "Fuel & Auto", "color": "#5C6B73"},
    {"id": "beauty", "label": "Fashion & Beauty", "color": "#D16BA5"},
    {"id": "home", "label": "Hardware & Electronics", "color": "#7A5C3E"},
    {"id": "stay", "label": "Hotels & Stays", "color": "#3BB4C1"},
    {"id": "other", "label": "Other Retail & Services", "color": "#8E8E93"},
]

_TAG_GROUP = {
    # amenity
    "restaurant": "food", "cafe": "food", "fast_food": "food", "food_court": "food",
    "ice_cream": "food",
    "bar": "nightlife", "pub": "nightlife", "nightclub": "nightlife", "alcohol": "nightlife",
    "wine": "nightlife", "beverages": "nightlife",
    "pharmacy": "health", "chemist": "health", "clinic": "health", "doctors": "health",
    "dentist": "health", "optician": "health", "medical_supply": "health",
    "herbalist": "health", "veterinary": "health",
    "bank": "finance", "bureau_de_change": "finance", "mobile_money_agent": "finance",
    "money_transfer": "finance", "money_lender": "finance", "pawnbroker": "finance",
    "fuel": "auto", "car_wash": "auto", "car": "auto", "car_repair": "auto",
    "car_parts": "auto", "tyres": "auto", "motorcycle": "auto",
    "motorcycle_repair": "auto",
    # shop
    "supermarket": "grocery", "convenience": "grocery", "kiosk": "grocery",
    "general": "grocery", "greengrocer": "grocery", "butcher": "grocery",
    "bakery": "grocery", "dairy": "grocery", "water": "grocery", "frozen_food": "grocery",
    "seafood": "grocery", "food": "grocery", "wholesale": "grocery",
    "clothes": "beauty", "shoes": "beauty", "hairdresser": "beauty", "beauty": "beauty",
    "cosmetics": "beauty", "tailor": "beauty", "boutique": "beauty", "fabric": "beauty",
    "jewelry": "beauty", "bag": "beauty", "second_hand": "beauty", "barber": "beauty",
    "hardware": "home", "doityourself": "home", "furniture": "home",
    "electronics": "home", "mobile_phone": "home", "computer": "home",
    "houseware": "home", "appliance": "home", "electrical": "home", "paint": "home",
    "trade": "home", "building_materials": "home",
    "hotel": "stay", "guest_house": "stay", "hostel": "stay", "motel": "stay",
    "apartment": "stay",
}


def classify(tags: dict) -> str | None:
    """Return the business group id for an OSM element, or None if not a business."""
    if tags.get("shop") in ("mall", "vacant", "no", "disused"):
        return None  # malls are anchors; vacant/disused shops are closures
    for key in ("amenity", "shop", "tourism", "leisure"):
        val = tags.get(key)
        if not val:
            continue
        if key == "leisure":
            return "other" if val == "fitness_centre" else None
        if key == "tourism":
            return _TAG_GROUP.get(val) if val in ("hotel", "guest_house", "hostel", "motel", "apartment") else None
        if key == "amenity" and val not in BUSINESS_AMENITIES.split("|"):
            continue
        return _TAG_GROUP.get(val, "other")
    return None


# Site-selection "anchors" (current snapshot only) and how to recognise them.
ANCHORS = [
    {"id": "transit", "label": "Matatu / bus stops"},
    {"id": "school", "label": "Schools"},
    {"id": "edu", "label": "Colleges & universities"},
    {"id": "health", "label": "Hospitals"},
    {"id": "market", "label": "Markets & malls"},
    {"id": "worship", "label": "Places of worship"},
]


def classify_anchor(tags: dict) -> str | None:
    a = tags.get("amenity")
    if tags.get("highway") == "bus_stop" or a == "bus_station" or tags.get("railway") == "station":
        return "transit"
    if a in ("school", "kindergarten"):
        return "school"
    if a in ("college", "university"):
        return "edu"
    if a == "hospital":
        return "health"
    if a == "marketplace" or tags.get("shop") == "mall":
        return "market"
    if a == "place_of_worship":
        return "worship"
    return None
