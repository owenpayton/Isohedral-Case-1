const SIDE_DEFINITIONS = {
  AB: { start: "A", end: "B", opposite: "C" },
  BC: { start: "B", end: "C", opposite: "A" },
  CA: { start: "C", end: "A", opposite: "B" },
};

const SIDE_KEYS = Object.keys(SIDE_DEFINITIONS);
const MODE_KEYS = ["R", "H"];
const VIEWBOX_PADDING = 32;
const MIN_ABSOLUTE_AREA = 3500;
const HANDLE_RADIUS = 8;
const TILE_KEY_PRECISION = 1000;
const POINT_EPS = 1e-4;
const ORIENTATION_EPS = 1e-6;

const stage = document.querySelector("#stage");
const tilingLayer = document.querySelector("#tiling-layer");
const neighborsLayer = document.querySelector("#neighbors-layer");
const baseLayer = document.querySelector("#base-layer");
const constructionLayer = document.querySelector("#construction-layer");
const labelsLayer = document.querySelector("#labels-layer");
const handlesLayer = document.querySelector("#handles-layer");
const modeButtons = Array.from(document.querySelectorAll(".mode-button"));
const patternReadout = document.querySelector("#pattern-readout");
const constructionReadout = document.querySelector("#construction-readout");
const tilingStatus = document.querySelector("#tiling-status");
const constructionToggle = document.querySelector("#construction-toggle");
const resetButton = document.querySelector("#reset-button");
const CONSTRUCTION_SIDE = "AB";

const initialVertices = {
  A: { x: 220, y: 140 },
  B: { x: 540, y: 190 },
  C: { x: 320, y: 390 },
};

const defaultSideModes = {
  AB: "R",
  BC: "R",
  CA: "R",
};

const state = {
  vertices: cloneVertices(initialVertices),
  sideModes: { ...defaultSideModes },
  drag: null,
  preview: null,
  showConstruction: false,
};

function clonePoint(point) {
  return { x: point.x, y: point.y };
}

function cloneVertices(vertices) {
  return {
    A: clonePoint(vertices.A),
    B: clonePoint(vertices.B),
    C: clonePoint(vertices.C),
  };
}

function copySideModes(sideModes) {
  return {
    AB: sideModes.AB,
    BC: sideModes.BC,
    CA: sideModes.CA,
  };
}

function triangleArea(a, b, c) {
  return 0.5 * (
    a.x * (b.y - c.y) +
    b.x * (c.y - a.y) +
    c.x * (a.y - b.y)
  );
}

function midpoint(a, b) {
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
  };
}

function projectPointOntoLine(point, lineStart, lineEnd) {
  const dx = lineEnd.x - lineStart.x;
  const dy = lineEnd.y - lineStart.y;
  const lengthSquared = dx * dx + dy * dy;

  if (lengthSquared === 0) {
    return clonePoint(point);
  }

  const projectionFactor = (
    ((point.x - lineStart.x) * dx) +
    ((point.y - lineStart.y) * dy)
  ) / lengthSquared;

  return {
    x: lineStart.x + projectionFactor * dx,
    y: lineStart.y + projectionFactor * dy,
  };
}

function reflectPointAcrossLine(point, lineStart, lineEnd) {
  const projection = projectPointOntoLine(point, lineStart, lineEnd);

  return {
    x: 2 * projection.x - point.x,
    y: 2 * projection.y - point.y,
  };
}

function rotatePoint180AroundMidpoint(point, lineStart, lineEnd) {
  const center = midpoint(lineStart, lineEnd);

  return {
    x: 2 * center.x - point.x,
    y: 2 * center.y - point.y,
  };
}

function createSvgElement(tagName, attributes = {}) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tagName);

  Object.entries(attributes).forEach(([name, value]) => {
    element.setAttribute(name, String(value));
  });

  return element;
}

function pointsToAttribute(points) {
  return points.map((point) => `${point.x},${point.y}`).join(" ");
}

function centroid(vertices) {
  return {
    x: (vertices.A.x + vertices.B.x + vertices.C.x) / 3,
    y: (vertices.A.y + vertices.B.y + vertices.C.y) / 3,
  };
}

function normalize(vector) {
  const length = Math.hypot(vector.x, vector.y);

  if (length === 0) {
    return { x: 0, y: 0 };
  }

  return {
    x: vector.x / length,
    y: vector.y / length,
  };
}

function outwardNormal(start, end, interiorPoint) {
  const edge = {
    x: end.x - start.x,
    y: end.y - start.y,
  };
  const mid = midpoint(start, end);
  let normal = normalize({ x: -edge.y, y: edge.x });
  const towardInterior = {
    x: interiorPoint.x - mid.x,
    y: interiorPoint.y - mid.y,
  };

  if ((normal.x * towardInterior.x) + (normal.y * towardInterior.y) > 0) {
    normal = { x: -normal.x, y: -normal.y };
  }

  return normal;
}

function vertexLabelPosition(point, center) {
  const direction = normalize({
    x: point.x - center.x,
    y: point.y - center.y,
  });

  return {
    x: point.x + direction.x * 20,
    y: point.y + direction.y * 20,
  };
}

function sideLabelPosition(start, end, interiorPoint) {
  const mid = midpoint(start, end);
  const normal = outwardNormal(start, end, interiorPoint);

  return {
    x: mid.x + normal.x * 24,
    y: mid.y + normal.y * 24,
  };
}

function buildHalfTurnArcPath(sourcePoint, imagePoint, centerPoint) {
  const radius = distanceBetween(centerPoint, sourcePoint);

  if (radius <= POINT_EPS) {
    return "";
  }

  return [
    `M ${sourcePoint.x} ${sourcePoint.y}`,
    `A ${radius} ${radius} 0 0 1 ${imagePoint.x} ${imagePoint.y}`,
  ].join(" ");
}

function pointAlongDirection(point, direction, distance) {
  return {
    x: point.x + (direction.x * distance),
    y: point.y + (direction.y * distance),
  };
}

function buildTickEndpoints(centerPoint, segmentDirection, tickLength = 12) {
  const normal = normalize({
    x: -segmentDirection.y,
    y: segmentDirection.x,
  });
  const halfTickLength = tickLength / 2;

  return {
    start: pointAlongDirection(centerPoint, normal, -halfTickLength),
    end: pointAlongDirection(centerPoint, normal, halfTickLength),
  };
}

function buildRightAnglePath(vertexPoint, edgeDirection, perpendicularDirection, size = 12) {
  const firstCorner = pointAlongDirection(vertexPoint, edgeDirection, size);
  const secondCorner = pointAlongDirection(firstCorner, perpendicularDirection, size);
  const thirdCorner = pointAlongDirection(vertexPoint, perpendicularDirection, size);

  return [
    `M ${firstCorner.x} ${firstCorner.y}`,
    `L ${secondCorner.x} ${secondCorner.y}`,
    `L ${thirdCorner.x} ${thirdCorner.y}`,
  ].join(" ");
}

function getStageBounds() {
  const viewBox = stage.viewBox.baseVal;

  return {
    x: viewBox.x,
    y: viewBox.y,
    width: viewBox.width,
    height: viewBox.height,
  };
}

function clampToViewBox(point) {
  const viewBox = stage.viewBox.baseVal;

  return {
    x: Math.min(
      viewBox.x + viewBox.width - VIEWBOX_PADDING,
      Math.max(viewBox.x + VIEWBOX_PADDING, point.x),
    ),
    y: Math.min(
      viewBox.y + viewBox.height - VIEWBOX_PADDING,
      Math.max(viewBox.y + VIEWBOX_PADDING, point.y),
    ),
  };
}

function getPointerPosition(event) {
  const svgPoint = stage.createSVGPoint();
  svgPoint.x = event.clientX;
  svgPoint.y = event.clientY;

  const matrix = stage.getScreenCTM();

  if (!matrix) {
    return null;
  }

  return clampToViewBox(svgPoint.matrixTransform(matrix.inverse()));
}

function distanceBetween(a, b) {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function maxEdgeLength(tile) {
  return Math.max(
    distanceBetween(tile.A, tile.B),
    distanceBetween(tile.B, tile.C),
    distanceBetween(tile.C, tile.A),
  );
}

function computeBounds(points) {
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);

  return {
    xMin: Math.min(...xs),
    xMax: Math.max(...xs),
    yMin: Math.min(...ys),
    yMax: Math.max(...ys),
  };
}

function expandBounds(bounds, margin) {
  return {
    x: bounds.x - margin,
    y: bounds.y - margin,
    width: bounds.width + (margin * 2),
    height: bounds.height + (margin * 2),
  };
}

function boundsOverlap(boundsA, boundsB, epsilon = 0) {
  const aLeft = "xMin" in boundsA ? boundsA.xMin : boundsA.x;
  const aRight = "xMax" in boundsA ? boundsA.xMax : boundsA.x + boundsA.width;
  const aTop = "yMin" in boundsA ? boundsA.yMin : boundsA.y;
  const aBottom = "yMax" in boundsA ? boundsA.yMax : boundsA.y + boundsA.height;
  const bLeft = "xMin" in boundsB ? boundsB.xMin : boundsB.x;
  const bRight = "xMax" in boundsB ? boundsB.xMax : boundsB.x + boundsB.width;
  const bTop = "yMin" in boundsB ? boundsB.yMin : boundsB.y;
  const bBottom = "yMax" in boundsB ? boundsB.yMax : boundsB.y + boundsB.height;

  return !(
    aRight < bLeft - epsilon ||
    aLeft > bRight + epsilon ||
    aBottom < bTop - epsilon ||
    aTop > bBottom + epsilon
  );
}

function pointInBounds(point, bounds) {
  return (
    point.x >= bounds.x - POINT_EPS &&
    point.x <= bounds.x + bounds.width + POINT_EPS &&
    point.y >= bounds.y - POINT_EPS &&
    point.y <= bounds.y + bounds.height + POINT_EPS
  );
}

function roundCoordinate(value) {
  return (Math.round(value * TILE_KEY_PRECISION) / TILE_KEY_PRECISION).toFixed(3);
}

function serializePoint(point) {
  return `${roundCoordinate(point.x)},${roundCoordinate(point.y)}`;
}

function makeLabeledTileKey(tile) {
  return `A:${serializePoint(tile.A)}|B:${serializePoint(tile.B)}|C:${serializePoint(tile.C)}`;
}

function makeGeometryKey(tile) {
  return [serializePoint(tile.A), serializePoint(tile.B), serializePoint(tile.C)]
    .sort()
    .join("|");
}

function createTile(labeledPoints) {
  const tile = {
    A: clonePoint(labeledPoints.A),
    B: clonePoint(labeledPoints.B),
    C: clonePoint(labeledPoints.C),
  };

  tile.points = [tile.A, tile.B, tile.C];
  tile.bounds = computeBounds(tile.points);
  tile.key = makeLabeledTileKey(tile);
  tile.geometryKey = makeGeometryKey(tile);

  return tile;
}

function getTileEdges(tile) {
  return SIDE_KEYS.map((sideKey) => {
    const definition = SIDE_DEFINITIONS[sideKey];

    return {
      sideKey,
      start: tile[definition.start],
      end: tile[definition.end],
    };
  });
}

function buildNeighborTile(tile, sideKey, mode) {
  const definition = SIDE_DEFINITIONS[sideKey];
  const startPoint = tile[definition.start];
  const endPoint = tile[definition.end];
  const oppositePoint = tile[definition.opposite];
  const transformedOpposite = mode === "R"
    ? reflectPointAcrossLine(oppositePoint, startPoint, endPoint)
    : rotatePoint180AroundMidpoint(oppositePoint, startPoint, endPoint);

  if (mode === "R") {
    return createTile({
      [definition.start]: startPoint,
      [definition.end]: endPoint,
      [definition.opposite]: transformedOpposite,
    });
  }

  return createTile({
    [definition.start]: endPoint,
    [definition.end]: startPoint,
    [definition.opposite]: transformedOpposite,
  });
}

function buildConstructionDemo(tile, sideKey, mode) {
  const definition = SIDE_DEFINITIONS[sideKey];
  const startPoint = tile[definition.start];
  const endPoint = tile[definition.end];
  const sourcePoint = tile[definition.opposite];
  const sideMidpoint = midpoint(startPoint, endPoint);
  const imagePoint = mode === "R"
    ? reflectPointAcrossLine(sourcePoint, startPoint, endPoint)
    : rotatePoint180AroundMidpoint(sourcePoint, startPoint, endPoint);
  const markerPoint = mode === "R"
    ? projectPointOntoLine(sourcePoint, startPoint, endPoint)
    : sideMidpoint;

  return {
    sideKey,
    mode,
    sourceVertexKey: definition.opposite,
    imageVertexLabel: `${definition.opposite}'`,
    sideStart: clonePoint(startPoint),
    sideEnd: clonePoint(endPoint),
    sourcePoint: clonePoint(sourcePoint),
    imagePoint,
    markerPoint,
    midpoint: sideMidpoint,
  };
}

function crossValue(a, b, c) {
  return ((b.x - a.x) * (c.y - a.y)) - ((b.y - a.y) * (c.x - a.x));
}

function samePoint(pointA, pointB) {
  return (
    Math.abs(pointA.x - pointB.x) <= POINT_EPS &&
    Math.abs(pointA.y - pointB.y) <= POINT_EPS
  );
}

function sameUndirectedEdge(edgeA, edgeB) {
  return (
    (samePoint(edgeA.start, edgeB.start) && samePoint(edgeA.end, edgeB.end)) ||
    (samePoint(edgeA.start, edgeB.end) && samePoint(edgeA.end, edgeB.start))
  );
}

function pointOnSegment(point, start, end) {
  if (Math.abs(crossValue(start, end, point)) > ORIENTATION_EPS) {
    return false;
  }

  return (
    point.x >= Math.min(start.x, end.x) - POINT_EPS &&
    point.x <= Math.max(start.x, end.x) + POINT_EPS &&
    point.y >= Math.min(start.y, end.y) - POINT_EPS &&
    point.y <= Math.max(start.y, end.y) + POINT_EPS
  );
}

function pointOnSegmentInterior(point, start, end) {
  return pointOnSegment(point, start, end) && !samePoint(point, start) && !samePoint(point, end);
}

function collinearOverlap(edgeA, edgeB) {
  const useX = Math.abs(edgeA.start.x - edgeA.end.x) >= Math.abs(edgeA.start.y - edgeA.end.y);
  const aStart = useX ? edgeA.start.x : edgeA.start.y;
  const aEnd = useX ? edgeA.end.x : edgeA.end.y;
  const bStart = useX ? edgeB.start.x : edgeB.start.y;
  const bEnd = useX ? edgeB.end.x : edgeB.end.y;
  const overlapStart = Math.max(Math.min(aStart, aEnd), Math.min(bStart, bEnd));
  const overlapEnd = Math.min(Math.max(aStart, aEnd), Math.max(bStart, bEnd));

  if (overlapEnd < overlapStart - POINT_EPS) {
    return null;
  }

  return {
    isSegment: overlapEnd - overlapStart > POINT_EPS,
  };
}

function hasOppositeSigns(valueA, valueB) {
  return (
    (valueA > ORIENTATION_EPS && valueB < -ORIENTATION_EPS) ||
    (valueA < -ORIENTATION_EPS && valueB > ORIENTATION_EPS)
  );
}

function classifySegmentRelation(edgeA, edgeB) {
  if (!boundsOverlap(computeBounds([edgeA.start, edgeA.end]), computeBounds([edgeB.start, edgeB.end]), POINT_EPS)) {
    return "none";
  }

  const o1 = crossValue(edgeA.start, edgeA.end, edgeB.start);
  const o2 = crossValue(edgeA.start, edgeA.end, edgeB.end);
  const o3 = crossValue(edgeB.start, edgeB.end, edgeA.start);
  const o4 = crossValue(edgeB.start, edgeB.end, edgeA.end);
  const collinear = (
    Math.abs(o1) <= ORIENTATION_EPS &&
    Math.abs(o2) <= ORIENTATION_EPS &&
    Math.abs(o3) <= ORIENTATION_EPS &&
    Math.abs(o4) <= ORIENTATION_EPS
  );

  if (collinear) {
    const overlap = collinearOverlap(edgeA, edgeB);

    if (!overlap) {
      return "none";
    }

    if (sameUndirectedEdge(edgeA, edgeB)) {
      return "same-edge";
    }

    return overlap.isSegment ? "collinear-overlap" : "touch";
  }

  if (hasOppositeSigns(o1, o2) && hasOppositeSigns(o3, o4)) {
    return "proper";
  }

  const touches = (
    (Math.abs(o1) <= ORIENTATION_EPS && pointOnSegment(edgeB.start, edgeA.start, edgeA.end)) ||
    (Math.abs(o2) <= ORIENTATION_EPS && pointOnSegment(edgeB.end, edgeA.start, edgeA.end)) ||
    (Math.abs(o3) <= ORIENTATION_EPS && pointOnSegment(edgeA.start, edgeB.start, edgeB.end)) ||
    (Math.abs(o4) <= ORIENTATION_EPS && pointOnSegment(edgeA.end, edgeB.start, edgeB.end))
  );

  return touches ? "touch" : "none";
}

function pointStrictlyInsideTriangle(point, tile) {
  if (tile.points.some((vertex) => samePoint(vertex, point))) {
    return false;
  }

  if (getTileEdges(tile).some((edge) => pointOnSegment(point, edge.start, edge.end))) {
    return false;
  }

  const c1 = crossValue(tile.A, tile.B, point);
  const c2 = crossValue(tile.B, tile.C, point);
  const c3 = crossValue(tile.C, tile.A, point);
  const hasPositive = c1 > ORIENTATION_EPS || c2 > ORIENTATION_EPS || c3 > ORIENTATION_EPS;
  const hasNegative = c1 < -ORIENTATION_EPS || c2 < -ORIENTATION_EPS || c3 < -ORIENTATION_EPS;

  return !(hasPositive && hasNegative);
}

function tileIntersectsBounds(tile, bounds) {
  if (!boundsOverlap(tile.bounds, bounds, POINT_EPS)) {
    return false;
  }

  if (tile.points.some((point) => pointInBounds(point, bounds))) {
    return true;
  }

  const corners = [
    { x: bounds.x, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y },
    { x: bounds.x + bounds.width, y: bounds.y + bounds.height },
    { x: bounds.x, y: bounds.y + bounds.height },
  ];

  if (corners.some((corner) => pointStrictlyInsideTriangle(corner, tile))) {
    return true;
  }

  const rectangleEdges = [
    { start: corners[0], end: corners[1] },
    { start: corners[1], end: corners[2] },
    { start: corners[2], end: corners[3] },
    { start: corners[3], end: corners[0] },
  ];

  return getTileEdges(tile).some((tileEdge) => (
    rectangleEdges.some((rectEdge) => classifySegmentRelation(tileEdge, rectEdge) !== "none")
  ));
}

function validateTilePair(tileA, tileB) {
  if (tileA.geometryKey === tileB.geometryKey) {
    return false;
  }

  let sharedEdge = null;

  for (const edgeA of getTileEdges(tileA)) {
    for (const edgeB of getTileEdges(tileB)) {
      const relation = classifySegmentRelation(edgeA, edgeB);

      if (relation === "proper" || relation === "collinear-overlap") {
        return false;
      }

      if (relation === "same-edge") {
        sharedEdge = { edgeA, edgeB };
      }
    }
  }

  for (const point of tileA.points) {
    for (const edge of getTileEdges(tileB)) {
      if (pointOnSegmentInterior(point, edge.start, edge.end)) {
        return false;
      }
    }
  }

  for (const point of tileB.points) {
    for (const edge of getTileEdges(tileA)) {
      if (pointOnSegmentInterior(point, edge.start, edge.end)) {
        return false;
      }
    }
  }

  for (const point of tileA.points) {
    if (!tileB.points.some((vertex) => samePoint(vertex, point)) && pointStrictlyInsideTriangle(point, tileB)) {
      return false;
    }
  }

  for (const point of tileB.points) {
    if (!tileA.points.some((vertex) => samePoint(vertex, point)) && pointStrictlyInsideTriangle(point, tileA)) {
      return false;
    }
  }

  if (sharedEdge) {
    const thirdA = tileA[SIDE_DEFINITIONS[sharedEdge.edgeA.sideKey].opposite];
    const thirdB = tileB[SIDE_DEFINITIONS[sharedEdge.edgeB.sideKey].opposite];
    const signA = crossValue(sharedEdge.edgeA.start, sharedEdge.edgeA.end, thirdA);
    const signB = crossValue(sharedEdge.edgeA.start, sharedEdge.edgeA.end, thirdB);

    if (!hasOppositeSigns(signA, signB)) {
      return false;
    }
  }

  return true;
}

function validateTilePatch(tiles) {
  for (let index = 0; index < tiles.length; index += 1) {
    for (let comparisonIndex = index + 1; comparisonIndex < tiles.length; comparisonIndex += 1) {
      const tileA = tiles[index];
      const tileB = tiles[comparisonIndex];

      if (!boundsOverlap(tileA.bounds, tileB.bounds, POINT_EPS)) {
        continue;
      }

      if (!validateTilePair(tileA, tileB)) {
        return false;
      }
    }
  }

  return true;
}

function translatePoint(point, vector) {
  return {
    x: point.x + vector.x,
    y: point.y + vector.y,
  };
}

function scaleVector(vector, scale) {
  return {
    x: vector.x * scale,
    y: vector.y * scale,
  };
}

function addVectors(vectorA, vectorB) {
  return {
    x: vectorA.x + vectorB.x,
    y: vectorA.y + vectorB.y,
  };
}

function solveLatticeCoordinates(point, origin, basisU, basisV) {
  const det = (basisU.x * basisV.y) - (basisU.y * basisV.x);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;

  return {
    i: ((dx * basisV.y) - (dy * basisV.x)) / det,
    j: ((basisU.x * dy) - (basisU.y * dx)) / det,
  };
}

function buildHalfTurnTiling(baseTile, viewBounds) {
  const basisU = {
    x: baseTile.B.x - baseTile.A.x,
    y: baseTile.B.y - baseTile.A.y,
  };
  const basisV = {
    x: baseTile.C.x - baseTile.A.x,
    y: baseTile.C.y - baseTile.A.y,
  };
  const diagonalPoint = {
    x: baseTile.B.x + baseTile.C.x - baseTile.A.x,
    y: baseTile.B.y + baseTile.C.y - baseTile.A.y,
  };
  const expandedBounds = expandBounds(viewBounds, maxEdgeLength(baseTile));
  const corners = [
    { x: expandedBounds.x, y: expandedBounds.y },
    { x: expandedBounds.x + expandedBounds.width, y: expandedBounds.y },
    { x: expandedBounds.x + expandedBounds.width, y: expandedBounds.y + expandedBounds.height },
    { x: expandedBounds.x, y: expandedBounds.y + expandedBounds.height },
  ];
  let minI = Infinity;
  let maxI = -Infinity;
  let minJ = Infinity;
  let maxJ = -Infinity;

  corners.forEach((corner) => {
    const latticePoint = solveLatticeCoordinates(corner, baseTile.A, basisU, basisV);
    minI = Math.min(minI, latticePoint.i);
    maxI = Math.max(maxI, latticePoint.i);
    minJ = Math.min(minJ, latticePoint.j);
    maxJ = Math.max(maxJ, latticePoint.j);
  });

  const tiles = [];
  const geometryKeys = new Set();
  const startI = Math.floor(minI) - 2;
  const endI = Math.ceil(maxI) + 2;
  const startJ = Math.floor(minJ) - 2;
  const endJ = Math.ceil(maxJ) + 2;

  for (let i = startI; i <= endI; i += 1) {
    for (let j = startJ; j <= endJ; j += 1) {
      const offset = addVectors(scaleVector(basisU, i), scaleVector(basisV, j));
      const tileOne = createTile({
        A: translatePoint(baseTile.A, offset),
        B: translatePoint(baseTile.B, offset),
        C: translatePoint(baseTile.C, offset),
      });
      const tileTwo = createTile({
        A: translatePoint(diagonalPoint, offset),
        B: translatePoint(baseTile.C, offset),
        C: translatePoint(baseTile.B, offset),
      });

      [tileOne, tileTwo].forEach((tile) => {
        if (!tileIntersectsBounds(tile, viewBounds)) {
          return;
        }

        if (geometryKeys.has(tile.geometryKey)) {
          return;
        }

        geometryKeys.add(tile.geometryKey);
        tiles.push(tile);
      });
    }
  }

  return tiles;
}

function computeDisabledModes(vertices, sideModes, viewBounds, constructionSide) {
  const disabledModesBySide = {};

  SIDE_KEYS.forEach((sideKey) => {
    disabledModesBySide[sideKey] = {};

    MODE_KEYS.forEach((mode) => {
      if (sideModes[sideKey] === mode) {
        disabledModesBySide[sideKey][mode] = false;
        return;
      }

      const hypotheticalModes = copySideModes(sideModes);
      hypotheticalModes[sideKey] = mode;
      const preview = buildTilingPreview(vertices, hypotheticalModes, viewBounds, {
        constructionSide,
        includeDisabledModes: false,
      });

      disabledModesBySide[sideKey][mode] = !preview.isValid;
    });
  });

  return disabledModesBySide;
}

function buildTilingPreview(vertices, sideModes, viewBounds, options = {}) {
  const includeDisabledModes = options.includeDisabledModes !== false;
  const constructionSide = CONSTRUCTION_SIDE;
  const baseTile = createTile(vertices);
  const localNeighbors = SIDE_KEYS.map((sideKey) => ({
    sideKey,
    mode: sideModes[sideKey],
    tile: buildNeighborTile(baseTile, sideKey, sideModes[sideKey]),
  }));
  const localTiles = [baseTile, ...localNeighbors.map((neighbor) => neighbor.tile)];
  const isValid = validateTilePatch(localTiles);
  const showFullTiling = isValid && SIDE_KEYS.every((sideKey) => sideModes[sideKey] === "H");
  const visibleTiles = showFullTiling ? buildHalfTurnTiling(baseTile, viewBounds) : [];
  const preview = {
    baseTile,
    tiles: localTiles,
    visibleTiles,
    localNeighbors,
    constructionDemo: buildConstructionDemo(baseTile, constructionSide, sideModes[constructionSide]),
    isValid,
    showFullTiling,
    disabledModesBySide: {},
  };

  if (includeDisabledModes) {
    preview.disabledModesBySide = computeDisabledModes(
      vertices,
      sideModes,
      viewBounds,
      constructionSide,
    );
  }

  return preview;
}

function buildPreviewForState(vertices, sideModes, options = {}) {
  return buildTilingPreview(vertices, sideModes, getStageBounds(), options);
}

function renderConstructionOverlay(preview) {
  if (!state.showConstruction) {
    return;
  }

  const demo = preview.constructionDemo;
  const modeClass = demo.mode === "R" ? "reflection" : "half-turn";
  const edgeDirection = normalize({
    x: demo.sideEnd.x - demo.sideStart.x,
    y: demo.sideEnd.y - demo.sideStart.y,
  });
  const lineExtension = 1000;
  const lineStart = demo.mode === "R"
    ? {
      x: demo.sideStart.x - (edgeDirection.x * lineExtension),
      y: demo.sideStart.y - (edgeDirection.y * lineExtension),
    }
    : demo.sideStart;
  const lineEnd = demo.mode === "R"
    ? {
      x: demo.sideEnd.x + (edgeDirection.x * lineExtension),
      y: demo.sideEnd.y + (edgeDirection.y * lineExtension),
    }
    : demo.sideEnd;
  const sideLine = createSvgElement("line", {
    class: `construction-side ${modeClass}`,
    x1: lineStart.x,
    y1: lineStart.y,
    x2: lineEnd.x,
    y2: lineEnd.y,
  });
  const sourcePoint = createSvgElement("circle", {
    class: "construction-point construction-source-point",
    cx: demo.sourcePoint.x,
    cy: demo.sourcePoint.y,
    r: 12,
  });
  const imagePoint = createSvgElement("circle", {
    class: `construction-point construction-image-point ${modeClass}`,
    cx: demo.imagePoint.x,
    cy: demo.imagePoint.y,
    r: 7,
  });
  const markerPoint = createSvgElement("circle", {
    class: `construction-marker ${modeClass}`,
    cx: demo.markerPoint.x,
    cy: demo.markerPoint.y,
    r: 5,
  });

  constructionLayer.append(sideLine);

  if (demo.mode === "R") {
    const sourceSegmentDirection = normalize({
      x: demo.sourcePoint.x - demo.markerPoint.x,
      y: demo.sourcePoint.y - demo.markerPoint.y,
    });
    const imageSegmentDirection = normalize({
      x: demo.imagePoint.x - demo.markerPoint.x,
      y: demo.imagePoint.y - demo.markerPoint.y,
    });
    const sourceGuide = createSvgElement("line", {
      class: "construction-guide reflection",
      x1: demo.sourcePoint.x,
      y1: demo.sourcePoint.y,
      x2: demo.markerPoint.x,
      y2: demo.markerPoint.y,
    });
    const imageGuide = createSvgElement("line", {
      class: "construction-guide reflection",
      x1: demo.markerPoint.x,
      y1: demo.markerPoint.y,
      x2: demo.imagePoint.x,
      y2: demo.imagePoint.y,
    });
    const rightAngle = createSvgElement("path", {
      class: "construction-annotation reflection",
      d: buildRightAnglePath(demo.markerPoint, edgeDirection, sourceSegmentDirection),
      fill: "none",
    });
    const sourceTick = buildTickEndpoints(
      midpoint(demo.sourcePoint, demo.markerPoint),
      sourceSegmentDirection,
    );
    const imageTick = buildTickEndpoints(
      midpoint(demo.markerPoint, demo.imagePoint),
      imageSegmentDirection,
    );
    const sourceTickLine = createSvgElement("line", {
      class: "construction-annotation reflection",
      x1: sourceTick.start.x,
      y1: sourceTick.start.y,
      x2: sourceTick.end.x,
      y2: sourceTick.end.y,
    });
    const imageTickLine = createSvgElement("line", {
      class: "construction-annotation reflection",
      x1: imageTick.start.x,
      y1: imageTick.start.y,
      x2: imageTick.end.x,
      y2: imageTick.end.y,
    });

    constructionLayer.append(sourceGuide, imageGuide, rightAngle, sourceTickLine, imageTickLine);
  } else {
    const sourceGuide = createSvgElement("line", {
      class: "construction-guide half-turn",
      x1: demo.sourcePoint.x,
      y1: demo.sourcePoint.y,
      x2: demo.markerPoint.x,
      y2: demo.markerPoint.y,
    });
    const imageGuide = createSvgElement("line", {
      class: "construction-guide half-turn",
      x1: demo.markerPoint.x,
      y1: demo.markerPoint.y,
      x2: demo.imagePoint.x,
      y2: demo.imagePoint.y,
    });
    const arcPath = buildHalfTurnArcPath(demo.sourcePoint, demo.imagePoint, demo.markerPoint);
    const halfSegmentLength = distanceBetween(demo.sideStart, demo.markerPoint);
    const tickOffset = Math.min(18, halfSegmentLength * 0.5);
    const leftTick = buildTickEndpoints(
      pointAlongDirection(demo.markerPoint, edgeDirection, -tickOffset),
      edgeDirection,
    );
    const rightTick = buildTickEndpoints(
      pointAlongDirection(demo.markerPoint, edgeDirection, tickOffset),
      edgeDirection,
    );
    const leftTickLine = createSvgElement("line", {
      class: "construction-annotation half-turn",
      x1: leftTick.start.x,
      y1: leftTick.start.y,
      x2: leftTick.end.x,
      y2: leftTick.end.y,
    });
    const rightTickLine = createSvgElement("line", {
      class: "construction-annotation half-turn",
      x1: rightTick.start.x,
      y1: rightTick.start.y,
      x2: rightTick.end.x,
      y2: rightTick.end.y,
    });

    constructionLayer.append(sourceGuide, imageGuide, leftTickLine, rightTickLine);

    if (arcPath) {
      const arc = createSvgElement("path", {
        class: "construction-guide half-turn",
        d: arcPath,
        fill: "none",
      });
      constructionLayer.append(arc);
    }
  }

  constructionLayer.append(sourcePoint, imagePoint, markerPoint);

  const imageLabelPosition = vertexLabelPosition(demo.imagePoint, demo.markerPoint);
  const imageLabel = createSvgElement("text", {
    class: `construction-image-label ${modeClass}`,
    x: imageLabelPosition.x,
    y: imageLabelPosition.y,
    "text-anchor": "middle",
    "dominant-baseline": "middle",
  });
  imageLabel.textContent = demo.imageVertexLabel;
  constructionLayer.append(imageLabel);

}

function renderScene() {
  const preview = state.preview;
  const baseTile = preview.baseTile;

  tilingLayer.textContent = "";
  neighborsLayer.textContent = "";
  baseLayer.textContent = "";
  constructionLayer.textContent = "";
  labelsLayer.textContent = "";
  handlesLayer.textContent = "";

  const highlightedKeys = new Set([
    baseTile.geometryKey,
    ...preview.localNeighbors.map((neighbor) => neighbor.tile.geometryKey),
  ]);

  preview.visibleTiles.forEach((tile) => {
    if (highlightedKeys.has(tile.geometryKey)) {
      return;
    }

    const polygon = createSvgElement("polygon", {
      class: "tiling-tile",
      points: pointsToAttribute(tile.points),
    });
    tilingLayer.append(polygon);
  });

  preview.localNeighbors.forEach((neighbor) => {
    const polygon = createSvgElement("polygon", {
      class: `neighbor ${neighbor.mode === "R" ? "reflection" : "half-turn"}`,
      points: pointsToAttribute(neighbor.tile.points),
    });
    neighborsLayer.append(polygon);
  });

  const basePolygon = createSvgElement("polygon", {
    class: "base-triangle",
    points: pointsToAttribute(baseTile.points),
  });
  baseLayer.append(basePolygon);

  renderConstructionOverlay(preview);

  const vertexCenter = centroid(baseTile);

  preview.localNeighbors.forEach((neighbor) => {
    const sideDefinition = SIDE_DEFINITIONS[neighbor.sideKey];
    const labelPoint = sideLabelPosition(
      baseTile[sideDefinition.start],
      baseTile[sideDefinition.end],
      baseTile[sideDefinition.opposite],
    );
    const sideLabel = createSvgElement("text", {
      class: "side-label",
      x: labelPoint.x,
      y: labelPoint.y,
      "text-anchor": "middle",
      "dominant-baseline": "middle",
    });
    sideLabel.textContent = `${neighbor.sideKey}:${neighbor.mode}`;
    labelsLayer.append(sideLabel);
  });

  ["A", "B", "C"].forEach((vertexKey) => {
    const point = baseTile[vertexKey];
    const labelPoint = vertexLabelPosition(point, vertexCenter);
    const vertexLabel = createSvgElement("text", {
      class: "vertex-label",
      x: labelPoint.x,
      y: labelPoint.y,
      "text-anchor": "middle",
      "dominant-baseline": "middle",
    });
    vertexLabel.textContent = vertexKey;
    labelsLayer.append(vertexLabel);

    const handle = createSvgElement("circle", {
      class: `handle${state.drag?.vertexKey === vertexKey ? " is-dragging" : ""}`,
      cx: point.x,
      cy: point.y,
      r: HANDLE_RADIUS,
      "data-vertex": vertexKey,
    });
    handlesLayer.append(handle);
  });

  patternReadout.textContent = `Current pattern: AB:${state.sideModes.AB}, BC:${state.sideModes.BC}, CA:${state.sideModes.CA}`;
  tilingStatus.textContent = "";
  constructionReadout.textContent = "";

  constructionToggle.textContent = state.showConstruction ? "Hide construction" : "Show construction";
  constructionToggle.setAttribute("aria-pressed", String(state.showConstruction));

  modeButtons.forEach((button) => {
    const sideKey = button.dataset.side;
    const mode = button.dataset.mode;
    const disabled = Boolean(preview.disabledModesBySide[sideKey]?.[mode]);

    button.disabled = disabled;
    button.setAttribute("aria-pressed", String(state.sideModes[sideKey] === mode));
  });
}

function tryUpdateVertex(vertexKey, nextPoint) {
  const candidateVertices = cloneVertices(state.vertices);
  candidateVertices[vertexKey] = nextPoint;
  const area = Math.abs(triangleArea(candidateVertices.A, candidateVertices.B, candidateVertices.C));

  if (area < MIN_ABSOLUTE_AREA) {
    return false;
  }

  const preview = buildPreviewForState(candidateVertices, state.sideModes);

  if (!preview.isValid) {
    return false;
  }

  state.vertices = candidateVertices;
  state.preview = preview;
  return true;
}

function startDrag(handle, pointerId) {
  state.drag = {
    vertexKey: handle.dataset.vertex,
    pointerId,
  };
  stage.setPointerCapture(pointerId);
  renderScene();
}

function finishDrag(pointerId) {
  if (!state.drag || state.drag.pointerId !== pointerId) {
    return;
  }

  if (stage.hasPointerCapture(pointerId)) {
    stage.releasePointerCapture(pointerId);
  }

  state.drag = null;
  renderScene();
}

function commitSideMode(sideKey, mode) {
  if (state.sideModes[sideKey] === mode) {
    return;
  }

  const nextSideModes = copySideModes(state.sideModes);
  nextSideModes[sideKey] = mode;
  const preview = buildPreviewForState(state.vertices, nextSideModes);

  if (!preview.isValid) {
    return;
  }

  state.sideModes = nextSideModes;
  state.preview = preview;
  renderScene();
}

modeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    if (button.disabled) {
      return;
    }

    commitSideMode(button.dataset.side, button.dataset.mode);
  });
});

constructionToggle.addEventListener("click", () => {
  state.showConstruction = !state.showConstruction;
  renderScene();
});

resetButton.addEventListener("click", () => {
  const preview = buildPreviewForState(initialVertices, state.sideModes);

  if (preview.isValid) {
    state.vertices = cloneVertices(initialVertices);
    state.preview = preview;
    renderScene();
    return;
  }

  const fallbackModes = copySideModes(defaultSideModes);
  const fallbackPreview = buildPreviewForState(initialVertices, fallbackModes);

  if (!fallbackPreview.isValid) {
    return;
  }

  state.vertices = cloneVertices(initialVertices);
  state.sideModes = fallbackModes;
  state.preview = fallbackPreview;
  renderScene();
});

stage.addEventListener("pointerdown", (event) => {
  const handle = event.target.closest(".handle");

  if (!handle) {
    return;
  }

  event.preventDefault();
  startDrag(handle, event.pointerId);
});

stage.addEventListener("pointermove", (event) => {
  if (!state.drag || state.drag.pointerId !== event.pointerId) {
    return;
  }

  const nextPoint = getPointerPosition(event);

  if (!nextPoint) {
    return;
  }

  if (tryUpdateVertex(state.drag.vertexKey, nextPoint)) {
    renderScene();
  }
});

stage.addEventListener("pointerup", (event) => {
  finishDrag(event.pointerId);
});

stage.addEventListener("pointercancel", (event) => {
  finishDrag(event.pointerId);
});

stage.addEventListener("lostpointercapture", (event) => {
  finishDrag(event.pointerId);
});

state.preview = buildPreviewForState(state.vertices, state.sideModes);

if (!state.preview.isValid) {
  state.sideModes = copySideModes(defaultSideModes);
  state.preview = buildPreviewForState(state.vertices, state.sideModes);
}

renderScene();
