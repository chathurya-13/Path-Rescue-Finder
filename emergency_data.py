CELL_TYPES = {
    0: {"name": "Clear road", "symbol": "", "risk": 1, "walkable": True},
    # Keep API payloads valid JSON; blocked roads are excluded by walkability.
    1: {"name": "Blocked road", "symbol": "×", "risk": 9999, "walkable": False},
    2: {"name": "Fire / accident", "symbol": "🔥", "risk": 10, "walkable": True, "hazard": True, "alert": "Warning: Fire or accident activity is reported on the selected route."},
    3: {"name": "Flooding", "symbol": "🌊", "risk": 7, "walkable": True, "hazard": True, "alert": "Warning: Flooding may affect the selected route. Please consider an alternative route."},
    4: {"name": "Rescue vehicle", "symbol": "🚑", "risk": 0, "walkable": True},
    5: {"name": "Incident location", "symbol": "✚", "risk": 0, "walkable": True},
    6: {"name": "Construction", "symbol": "🚧", "risk": 4, "walkable": True, "hazard": True, "alert": "Warning: Construction activity may delay travel on the selected route."},
    7: {"name": "Heavy traffic", "symbol": "🚗", "risk": 3, "walkable": True, "hazard": True, "alert": "Warning: Heavy traffic is reported on the selected route."},
    8: {"name": "Accident", "symbol": "⚠", "risk": 8, "walkable": True, "hazard": True, "alert": "Warning: An accident is reported on the selected route."},
}

DEFAULT_GRID = [
    [4, 0, 0, 0, 1, 0, 0],
    [0, 0, 2, 0, 1, 0, 0],
    [0, 1, 2, 0, 0, 0, 0],
    [0, 1, 0, 0, 3, 3, 0],
    [0, 0, 0, 0, 0, 0, 0],
    [0, 0, 1, 1, 0, 0, 5]
]

def get_tile_cost(cell_value):
    return CELL_TYPES.get(cell_value, {}).get("risk", float('inf'))

def is_walkable(cell_value):
    return CELL_TYPES.get(cell_value, {}).get("walkable", False)
