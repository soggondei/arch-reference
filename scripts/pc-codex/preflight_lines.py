"""Read-only dimension and leader checks on a plotted sheet (paper mm)."""
import math
import re


_DIM = re.compile(r'DIM|치수', re.I)
_LEADER = re.compile(r'LEAD|지시|인출선', re.I)
_SYMBOL = re.compile(r'(?:^|[-_])(?:SYM|ANNO|TEX|TEXT|NOTE|주석)(?:$|[-_])', re.I)
_PAPER = re.compile(r'^(?:LV(?:\d+)?[-_](?:NOTES?|LABEL|GRID|VALUE|LOGO|BORDER|TITLE)|0_SHEET|DEFPOINTS$)|LEGEND|범례', re.I)


def _outside(box, crop, tolerance=.10):
    return (box[0] < crop[0]-tolerance or box[1] < crop[1]-tolerance
            or box[2] > crop[2]+tolerance or box[3] > crop[3]+tolerance)


def _core(box):
    # Avoid counting white space in the glyph's em box as ink.
    l, t, r, b = box
    dx, dy = (r-l)*.16, (b-t)*.18
    return l+dx, t+dy, r-dx, b-dy


def _continues(first, second):
    # PDF content order keeps rotated dimensions together even when several
    # short strings are close on paper. Never join parallel baselines.
    _, layer, x, y, (l, t, r, b) = first
    _, tag, u, v, (a, c, d, e) = second
    if layer != tag:
        return False
    return ((abs(y-v) < .08 and min(abs(r-a), abs(l-d)) < .48)
            or (abs(x-u) < .08 and min(abs(t-e), abs(b-c)) < .48))


def _partial(first, second):
    """True for a shared collinear interior with a distinct overhang at each end."""
    _, x, y, u, v = first
    _, a, b, c, d = second
    length = math.hypot(u-x, v-y)
    other = math.hypot(c-a, d-b)
    if min(length, other) < 2.0:
        return False
    dx, dy = (u-x)/length, (v-y)/length
    if max(abs((a-x)*dy-(b-y)*dx), abs((c-x)*dy-(d-y)*dx)) > .035:
        return False
    start, end = sorted(((a-x)*dx+(b-y)*dy, (c-x)*dx+(d-y)*dy))
    common = min(length, end)-max(0., start)
    # Shared extension lines and repeated ticks at an adjacent dimension
    # normally have a common endpoint or one lies entirely on the other.
    return common > 1.0 and min(length, other)-common > .55


def line_review(glyphs, lines, crop, intersects, overlap):
    """One flag set per fixed dimension caption or identifiable annotation line."""
    captions, other_text = [], []
    previous = None
    for g in glyphs:
        text, layer, _, _, box = g
        if _PAPER.search(layer):
            previous = None
        elif _DIM.search(layer):
            if previous is None or not _continues(previous, g):
                captions.append([])
            previous = g
            if text.strip():
                captions[-1].append(box)
        else:
            previous = None
            if text.strip() and overlap(box, crop):
                other_text.append((layer, box))

    # Mixed SYM layers contain room frames, grid symbols and keys as well
    # as leaders. Require a horizontal landing next to an annotation.
    note_boxes = [b for tag, b in other_text if _SYMBOL.search(tag)]
    def role(s):
        layer, x, y, u, v = s
        if _DIM.search(layer):
            return 'dimension'
        if _LEADER.search(layer):
            return 'leader'
        if _SYMBOL.search(layer) and abs(v-y) < .06 and abs(x-u) > 1.:
            left, right = sorted((x, u))
            if any(t < y < b and (0 <= l-right < 1.4 or 0 <= left-r < 1.4)
                   for l, t, r, b in note_boxes):
                return 'leader'
        return 'line'

    obstacles, reviewed = [], []
    for s in lines:
        if _PAPER.search(s[0]) or not intersects(crop, s, -.01):
            continue
        kind = role(s)
        obstacles.append((kind, s))
        if kind != 'line':
            _, x, y, u, v = s
            box = min(x,u), min(y,v), max(x,u), max(y,v)
            flags = set()
            if _outside(box, crop) and intersects(crop, s, -.12):
                flags.update((kind, 'clip'))
            # A-DIM ticks and arrowheads appear as many short paths. They
            # remain text obstacles; count them separately only when cut.
            elif s[0].upper() == 'A-DIM' and math.hypot(u-x, v-y) <= 2.55:
                continue
            reviewed.append((kind, s, flags))

    # A crossing at one point, including a dimension and its extension, is
    # expected. Only mark a measurable, partially superimposed length.
    nearby = []
    for kind, s, flags in sorted(reviewed, key=lambda z: min(z[1][1], z[1][3])):
        left = min(s[1], s[3]) - .04
        nearby = [r for r in nearby if max(r[1][1], r[1][3]) >= left]
        for other_kind, other, seen in nearby:
            if _partial(s, other):
                flags.update((kind, other_kind))
                seen.update((kind, other_kind))
        nearby.append((kind, s, flags))

    result = []
    active = [group for group in captions if any(overlap(b, crop) for b in group)]
    cores = [[_core(b) for b in group if overlap(b, crop)] for group in active]
    fixed = [_core(b) for _, b in other_text]
    for i, group in enumerate(active):
        flags = set()
        if any(_outside(b, crop) for b in group):
            flags.add('clip')
        l, t = min(b[0] for b in group), min(b[1] for b in group)
        r, b = max(b[2] for b in group), max(b[3] for b in group)
        for kind, s in obstacles:
            if intersects((l,t,r,b), s) and any(intersects(core, s) for core in cores[i]):
                flags.add(kind)
        if (any(overlap(a, c) for a in cores[i] for c in fixed)
                or any(overlap(a, c) for j, boxes in enumerate(cores) if j != i
                       for a in cores[i] for c in boxes)):
            flags.add('text')
        if flags:
            flags.add('dimension')
        result.append(flags)
    return result + [flags for _, _, flags in reviewed]
