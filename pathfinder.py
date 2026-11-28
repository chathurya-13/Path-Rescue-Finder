"""Risk-aware route scoring for the emergency grid simulator."""
import heapq
from emergency_data import CELL_TYPES, is_walkable


def heuristic(a, b):
    return abs(a[0] - b[0]) + abs(a[1] - b[1])


def endpoints(grid):
    start = goal = None
    for r, row in enumerate(grid):
        for c, value in enumerate(row):
            if value == 4:
                start = (r, c)
            elif value == 5:
                goal = (r, c)
    return start, goal


def _neighbors(node, grid):
    rows, cols = len(grid), len(grid[0])
    r, c = node
    for dr, dc in ((-1, 0), (1, 0), (0, -1), (0, 1)):
        nr, nc = r + dr, c + dc
        if 0 <= nr < rows and 0 <= nc < cols and is_walkable(grid[nr][nc]):
            yield (nr, nc)


def _tile_cost(value, vehicle, severity, traffic):
    tile = CELL_TYPES[value]
    if value in (4, 5):
        return 1.0
    # Higher severity puts more weight on travel time; high-risk vehicles can
    # traverse some hazards more safely, but blocked roads remain impassable.
    risk_weight = max(0.35, 1.35 - severity * 0.12)
    capability = {"ambulance": 1.0, "fire_engine": 0.72, "rescue": 0.85}.get(vehicle, 1.0)
    return 1 + tile.get("risk", 1) * risk_weight * capability + traffic


def _shortest(grid, start, goal, vehicle, severity, traffic, penalties=None):
    penalties = penalties or {}
    frontier = [(heuristic(start, goal), 0, start)]
    costs = {start: 0}
    previous = {start: None}
    while frontier:
        _, cost, node = heapq.heappop(frontier)
        if cost != costs[node]:
            continue
        if node == goal:
            break
        for nxt in _neighbors(node, grid):
            value = grid[nxt[0]][nxt[1]]
            new_cost = cost + _tile_cost(value, vehicle, severity, traffic) + penalties.get(nxt, 0)
            if new_cost < costs.get(nxt, float("inf")):
                costs[nxt] = new_cost
                previous[nxt] = node
                heapq.heappush(frontier, (new_cost + heuristic(nxt, goal), new_cost, nxt))
    if goal not in previous:
        return None
    path, node = [], goal
    while node is not None:
        path.append(node)
        node = previous[node]
    return list(reversed(path))


def _summarize(path, grid, traffic, severity):
    hazards = []
    risk = 0
    for r, c in path:
        value = grid[r][c]
        cell = CELL_TYPES[value]
        risk += cell.get("risk", 0)
        if cell.get("hazard"):
            hazards.append({"type": cell["name"], "row": r, "col": c, "message": cell["alert"]})
    distance = len(path) - 1
    # Grid units are simulation blocks, not real-world map distances.
    minutes = round(distance * (0.75 + traffic * 0.12) + risk * 0.18 + max(0, 5 - severity) * 0.4, 1)
    return {
        "path": path,
        "distance": distance,
        "risk_score": risk,
        "estimated_time_min": minutes,
        "hazards": hazards,
        "status": "Route ready" if not hazards else "Route available with hazards",
    }


def find_emergency_route(grid, vehicle="ambulance", severity=3, traffic=1):
    start, goal = endpoints(grid)
    if start is None or goal is None:
        return {"error": "Place exactly one start and destination on the map."}
    primary_path = _shortest(grid, start, goal, vehicle, severity, traffic)
    if not primary_path:
        return {"error": "No passable route is available. Review road blockages."}
    primary = _summarize(primary_path, grid, traffic, severity)

    # Find a meaningfully different second option by penalizing roads used by
    # the primary route, then choose the safest practical candidate.
    penalties = {point: 7 for point in primary_path[1:-1]}
    alt_path = _shortest(grid, start, goal, vehicle, severity, traffic, penalties)
    alternatives = []
    if alt_path and alt_path != primary_path:
        alternatives.append(_summarize(alt_path, grid, traffic, severity))
    return {"route": primary, "alternatives": alternatives, "vehicle": vehicle,
            "severity": severity, "traffic_level": traffic,
            "alerts": [h["message"] for h in primary["hazards"]]}
