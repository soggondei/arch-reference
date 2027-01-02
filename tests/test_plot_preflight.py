"""Synthetic plotting tests. No site, CAD or project files required."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'scripts'/'pc-codex'))
from preflight import analyze, arrange, frame, intersects, overlap
from preflight_lines import line_review

CROP = (100, 30, 290, 240)


def note(y, value='석고보드', editable=True):
    return dict(box=(155,y-1,165,y+1), baseline=y+.75, text=value, layer='TEX',
                issues={'dimension'}, material=True, movable=editable)


def leader(y):
    return ('SYM', 150, y, 154.4, y)


def glyph(x,y,layer='DIM'):
    return ('1',layer,x,y,(x,y-1,x+1,y))


class PrintTests(unittest.TestCase):
    def test_real_scale(self):
        rect,scale=frame(dict(bounds=[0,0,30000,18000],scale='1:150'))
        self.assertEqual(scale,150)
        self.assertEqual(rect,(113.5,79,313.5,199))

    def test_segment_not_bounding_rectangle(self):
        b=(101,50,104,53)
        self.assertFalse(intersects(b,('L',100,40,120,60)))
        self.assertTrue(intersects(b,('L',100,49,120,69)))
        self.assertTrue(intersects(b,('L',103,48,103,51)))

    def test_common_number_for_exact_repeat(self):
        lines=[leader(50),leader(54),leader(58),('DIM',161,40,161,75)]
        obj={'aa':note(50),'ab':note(54),'ac':note(58,'몰탈')}
        moves=arrange(obj,lines,[],CROP)
        self.assertEqual([m['key'] for m in moves],['01','01','02'])
        self.assertTrue(all(154.4 < m['x'] < 158 for m in moves))
        self.assertEqual(obj['aa']['text'],'석고보드')

    def test_never_overwrite_or_move_if_unsure(self):
        self.assertFalse(arrange({'a':note(50,editable=False)},[],[],CROP))
        self.assertFalse(arrange({'a':note(50)},[],[('DIM',CROP)],CROP))
        self.assertFalse(arrange({'a':note(50)},[('WALL',160,40,160,70)],
                                 [('TITLE',(315,54,345,64))],CROP))
        obj=note(50)
        obj['layer']='AXIS'
        self.assertFalse(arrange({'a':obj},[],[],CROP))

    def test_clip_and_sloping_leader(self):
        sheet=dict(bounds=[0,0,20000,10000],scale='1:100',notes=[['F','TEX','1',19950,5000,True]])
        scene=([glyph(313,139,'TEX')],[('LEADER',312,137,314,139)])
        marks,lines,fixed,crop=analyze(sheet,None,scene)
        self.assertEqual(marks['F']['issues'],{'clip','leader'})
        moves=arrange(marks,lines,fixed,crop)
        self.assertEqual(moves[0]['key'],'')
        self.assertLess(moves[0]['x'],311.5)

    def test_fixed_dimension_leader_and_crossing(self):
        lines=[('DIM',120,60,150,60),('LEADER',140,60,175,60),
               ('DIM',130,48,130,70),('LEADER',225,100,315,170)]
        rows=line_review([glyph(177,90)],lines+[('WAL',177.5,85,177.5,94)],CROP,intersects,overlap)
        self.assertEqual(rows[0],{'dimension','line'})
        self.assertEqual(rows[1:3],[{'dimension','leader'}]*2)
        self.assertFalse(rows[3])
        self.assertEqual(rows[-1],{'clip','leader'})


if __name__=='__main__':
    unittest.main()
