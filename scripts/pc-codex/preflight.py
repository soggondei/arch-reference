"""LV LAB A3 plot preflight. Local ZYXCAD vector proofs, millimetres from top left."""
import json
import math
import re
import sys
from collections import Counter
from pathlib import Path

from pdfminer.converter import PDFPageAggregator
from pdfminer.layout import LTChar, LTCurve, LTContainer
from pdfminer.pdfinterp import PDFPageInterpreter, PDFResourceManager
from pdfminer.pdfpage import PDFPage
from pdfminer.pdftypes import resolve1
from pdfminer.utils import decode_text

MM = 25.4 / 72


class Layers(PDFPageAggregator):
    def begin_tag(self, tag, props=None):
        self.tags.append(self.layers.get(getattr(props, 'name', ''), ''))

    def end_tag(self):
        if self.tags:
            self.tags.pop()

    def render_char(self, *args, **kwargs):
        result = super().render_char(*args, **kwargs)
        self.cur_item._objs[-1].layer = self.tags[-1] if self.tags else ''
        return result

    def paint_path(self, *args, **kwargs):
        n = len(self.cur_item._objs)
        super().paint_path(*args, **kwargs)
        for obj in self.cur_item._objs[n:]:
            obj.layer = self.tags[-1] if self.tags else ''


def unpack(obj):
    if isinstance(obj, LTContainer):
        for sub in obj:
            yield from unpack(sub)
    else:
        yield obj


def strokes(page):
    manager = PDFResourceManager()
    device = Layers(manager)
    device.tags = []
    props = resolve1(page.resources.get('Properties', {}))
    device.layers = {k: decode_text(resolve1(v).get('Name', b'')) for k, v in props.items()}
    PDFPageInterpreter(manager, device).process_page(page)
    scene = device.get_result()
    if abs(scene.width * MM - 420) > .5 or abs(scene.height * MM - 297) > .5:
        raise ValueError('Expected landscape A3 proof')
    glyphs, lines = [], []
    for obj in unpack(scene):
        layer = getattr(obj, 'layer', '')
        if isinstance(obj, LTChar):
            x, y = obj.matrix[4] * MM, 297 - obj.matrix[5] * MM
            # Use the printed glyph band rather than em-box line spacing.
            h = obj.size * MM
            u, v = obj.x0 * MM, obj.x1 * MM
            if obj.upright and abs(obj.matrix[1]) < .001:
                box = (u+.04, y-h*.76, v-.04, y+h*.11)
            else:
                box = (u, 297-obj.y1*MM, v, 297-obj.y0*MM)
            glyphs.append((obj.get_text(), layer, x, y, box))
        elif isinstance(obj, LTCurve) and obj.stroke:
            points = [(x*MM, 297-y*MM) for x, y in obj.pts]
            for a, b in zip(points, points[1:]):
                if math.dist(a, b) >= .5:
                    lines.append((layer, *a, *b))
    return glyphs, lines


MATERIAL = re.compile(r'THK|콘크리트|시멘트|난간|판넬|패널|장판|석고|모르타르|몰탈|단열|무늬코트|쇠흙|화강석|벽돌|방수|잡석|와이어|필름|타일|페인트|도장|마감|석재|유리면|보드|미장|배수판|모래|방습|우레탄|비닐', re.I)
NOTE_LAYER = re.compile(r'^(?:TEX|TEXT|NOTE|TXT|ANNO|주석|재료|A[-_](?:NOTE|TEXT|ANNO|TXT))$', re.I)
DIM = re.compile(r'(?:DIM|치수)', re.I)
LEAD = re.compile(r'(?:LEAD|지시|SYM|ANNO|TEX)', re.I)


def kind(layer):
    if DIM.search(layer):
        return 'dimension'
    if LEAD.search(layer):
        return 'leader'
    return 'line'


def intersects(box, line, pad=0):
    _, x, y, u, v = line
    a, b, c, d = box
    if max(x,u) < a-pad or min(x,u) > c+pad or max(y,v) < b-pad or min(y,v) > d+pad:
        return False
    # Parametric segment clipping handles sloping leaders and wall lines.
    lo, hi = 0., 1.
    for start, delta, left, right in ((x,u-x,a-pad,c+pad), (y,v-y,b-pad,d+pad)):
        if abs(delta) < 1e-9:
            if not left <= start <= right:
                return False
        else:
            i, j = (left-start)/delta, (right-start)/delta
            lo, hi = max(lo,min(i,j)), min(hi,max(i,j))
    return lo <= hi


def overlap(a, b, pad=0.):
    return a[0] < b[2]+pad and b[0] < a[2]+pad and a[1] < b[3]+pad and b[1] < a[3]+pad


def inside(a,b,tol=0.):
    return a[0]>=b[0]-tol and a[1]>=b[1]-tol and a[2]<=b[2]+tol and a[3]<=b[3]+tol


def frame(sheet):
    a,b,c,d = sheet['bounds']
    scale = sheet['scale']
    den = max((c-a)/392, (d-b)/241) if scale=='NTS' else float(scale[2:])
    w, h = (c-a)/den, (d-b)/den
    return (213.5-w/2,139-h/2,213.5+w/2,139+h/2), den


def caption(chars):
    boxes = [c[4] for c in chars if c[0].strip()]
    return (min(b[0] for b in boxes), min(b[1] for b in boxes),
            max(b[2] for b in boxes), max(b[3] for b in boxes))


def clean(s):
    return ''.join(s.split())


def analyze(sheet, page, scene=None):
    glyphs, lines = scene if scene is not None else strokes(page)
    crop, den = frame(sheet)
    x0, _, _, top = sheet['bounds']
    marks = {}
    used = set()
    for handle, layer, text, x, y, can_move in sheet['notes']:
        px, py = crop[0]+(x-x0)/den, crop[1]+(top-y)/den
        value = clean(text)
        if not value:
            continue
        candidates = []
        for i,(ch,tag,u,v,_) in enumerate(glyphs):
            if ch!=value[0] or i in used or (tag and layer.lower()!=tag.lower()) or abs(u-px)>3 or abs(v-py)>2:
                continue
            ids, word = [], ''
            for k in range(i,min(len(glyphs),i+len(text)+8)):
                char = glyphs[k]
                if char[1]!=tag or k in used:
                    break
                word += clean(char[0])
                if not value.startswith(word):
                    break
                ids.append(k)
                if word == value:
                    candidates.append((math.hypot(u-px,v-py), ids))
                    break
        material = bool(NOTE_LAYER.match(layer) and MATERIAL.search(text))
        if not candidates:
            # Do not guess an object's identity if the driver has outlined it.
            # Retain edge candidates even if the clipped string is incomplete.
            if min(px-crop[0],crop[2]-px,py-crop[1],crop[3]-py)<1.0:
                marks[handle] = dict(box=(px,py,px,py), text=text, issues={'clip'}, material=False, movable=False)
            continue
        dist, ids = min(candidates)
        chars = [glyphs[k] for k in ids]
        used.update(ids)
        box = caption(chars)
        issues = set() if inside(box,crop,.05) else {'clip'}
        for line in lines:
            if layer.upper()=='WAL' and len(value)==1 and kind(line[0])=='line':
                continue  # axis bubbles are intentional
            if intersects(box,line,.07):
                issues.add(kind(line[0]))
        marks[handle] = dict(box=box,text=text,layer=layer,issues=issues,material=material,
            movable=bool(can_move and dist<.4 and len(text)<=40 and abs(chars[0][3]-chars[-1][3])<.15),
            baseline=chars[0][3])
    # Dimensions and nested text may not have a directly editable model
    # handle. Keep all of their glyphs as fixed obstacles.
    fixed = [(c[1],c[4]) for i,c in enumerate(glyphs) if i not in used and c[0].strip()]
    for key, t in marks.items():
        if any(key!=other and overlap(t['box'],label['box'],.03) for other,label in marks.items()):
            t['issues'].add('text')
        for layer,box in fixed:
            if overlap(t['box'],box,.03):
                t['issues'].add('dimension' if DIM.search(layer) else 'text')
    return marks, lines, fixed, crop


def landing(mark,lines):
    """Find a leader landing on either side, with the stem left in place."""
    x,y,r,b = mark['box']
    mid = mark['baseline']-.8
    options=[]
    for layer,x1,y1,x2,y2 in lines:
        if kind(layer)!='leader' or abs(y2-y1)>.06 or abs(y1-mid)>.54 or abs(x1-x2)<1.:
            continue
        left, right = sorted((x1,x2))
        for sign,tip,gap in ((1,right,x-right),(-1,left,left-r)):
            if -.8<gap<(8.65 if sign<0 else 1.4):
                options.append((abs(gap-.62)+abs(y1-mid)*3,tip,y1,sign))
    if options:
        return min(options)[1:]
    return None

# Restrict moves to locally identifiable TEXT. Never infer a change in
# dimension value or move an arrowhead with its underlying geometry.
def arrange(marks, lines, fixed, crop):
    taken = {k:v['box'] for k,v in marks.items()}
    occupied = [box for _,box in fixed]
    moves, table = [], {}
    legend = (310., 37., 403., 242.)
    room = crop[2] < legend[0]-1 and not any(intersects(legend,l) for l in lines) and not any(
        overlap(legend,box) for box in occupied)

    def free(key, box):
        return (inside(box,crop,-.35) and
                not any(k!=key and overlap(box,occupied_box,.19) for k,occupied_box in taken.items()) and
                not any(overlap(box,item,.19) for item in occupied) and
                not any(intersects(box,line,.16) for line in lines))

    targets = sorted((k for k,t in marks.items() if t['issues'] and t['movable']
                      and NOTE_LAYER.fullmatch(t['layer'])),
                     key=lambda k: (not marks[k]['material'],marks[k]['box'][1],marks[k]['box'][0]))
    for key in targets:
        t = marks[key]
        x,y,r,b = t['box']
        base = t['baseline']
        value = t['text']
        tip = landing(t,lines)
        if room and t['material'] and (value in table or len(table)<25) and len(value)<=29:
            # At 1.5 mm CAD height allow a slightly larger ink envelope
            # around both digits. Preserve the level of each leader row.
            u,v,sign = tip or (x-.55,base-.75,1)
            left = u+.42 if sign==1 else u-2.12
            offsets = [(a*sign,dy) for a in (0,.4,.8,1.2,1.6,2,2.5,3)
                       for dy in (0,.22,-.22,.44,-.44,-.68,.68)]
            if tip is None:
                offsets += [(a,dy) for a in (-1,3.5,4,5,6,-2,-3)
                            for dy in (0,-.5,.5,-1,1)]
            for dx,dy in sorted(offsets,key=lambda pair: abs(pair[0])+3*abs(pair[1])):
                px,py = left+dx,v+.75+dy
                box=(px-.05,py-1.68,px+1.71,py+.25)
                if free(key,box):
                    code=table.setdefault(value,format(len(table)+1,'02'))
                    moves.append(dict(id=key,key=code,x=px,y=py))
                    taken[key]=box
                    break
            if taken[key]!=t['box']:
                continue

        # With no key, preserve the entire original string, size and style.
        # Restrict displacement so labels stay inside their original context.
        offsets=[(i*.5,j*.5) for i in range(-7,8) for j in range(-4,5)
                 if i or j]
        for dx,dy in sorted(offsets,key=lambda pair: abs(pair[0])+2*abs(pair[1])):
            if tip and (abs(dy)>.5 or dx*tip[2]<0):
                continue
            box=(x+dx,y+dy,r+dx,b+dy)
            if free(key,box):
                moves.append(dict(id=key,key='',x=x+dx-.04,y=base+dy))
                taken[key]=box
                break
    return moves


def review(sheet, final):
    from preflight_lines import line_review
    filename = sheet['file']
    if not re.fullmatch(r'(page|fixed)-[0-9]{2}\.pdf', filename):
        raise ValueError('Unexpected proof')
    with open(filename,'rb') as stream:
        page, = PDFPage.get_pages(stream)
        scene = strokes(page)
        marks,lines,fixed,crop = analyze(sheet,page,scene)
    issues = [t['issues'] for t in marks.values()]
    issues.extend(line_review(scene[0],lines,crop,intersects,overlap))
    if not marks and sheet['notes']:
        raise ValueError('No selectable note text in proof')
    moves = [] if final else arrange(marks,lines,fixed,crop)
    if final:
        for id_ in sheet['moved']:
            if id_ not in marks or 'baseline' not in marks[id_]:
                raise ValueError('Replotted note not found '+id_)
        # Check the legend itself, including exact text, font extraction
        # and any spill beyond the right edge of the standard layout.
        for key,value in sheet['legend'].items():
            y = 65.0 + (int(key)-1)*6.6
            row = sorted((c for c in scene[0] if c[1]=='LV619-NOTES' and abs(c[3]-y)<.4),
                         key=lambda c:c[2])
            if not row or clean(''.join(c[0] for c in row)) != key+clean(value) or caption(row)[2]>403:
                raise ValueError('Invalid legend '+key)
    counters = Counter(k for issue in issues for k in issue)
    return dict(number=sheet['number'],checkedCount=len(issues),before=sum(bool(x) for x in issues),
                text=counters['text'],dimension=counters['dimension'],leader=counters['leader'],
                clip=counters['clip'],moves=moves)


if __name__=='__main__':
    # -I isolates the runtime. Only the installed sibling module is trusted.
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    request = json.loads(Path('sheets619.json').read_text(encoding='utf-8-sig'))
    result = [review(s,request['final']) for s in request['sheets']]
    Path('review619.json').write_text(json.dumps(result,allow_nan=False),encoding='ascii')
