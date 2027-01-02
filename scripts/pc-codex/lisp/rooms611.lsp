; LV LAB 06-11. Pure geometry, WCS mm. A path is (layer ((x y) ...) handle).
; Wall segments are (axis constant start end). 0 horizontal, 1 vertical.
(defun lv611:req (u v) (equal u v 0.001))
(defun lv611:rxy (axis c pos)
  (if (= axis 0) (list pos c) (list c pos)))
(defun lv611:rorient (a b p)
  (- (* 1.0 (- (car b) (car a)) (- (cadr p) (cadr a)))
     (* 1.0 (- (cadr b) (cadr a)) (- (car p) (car a)))))
(defun lv611:rarea (ring / a b z total)
  (setq a (car ring) b (last ring) total 0.0)
  (foreach z ring
    (setq total (+ total (lv611:rorient a b z)) b z))
  (/ total 2.0))
(defun lv611:ron (p a b)
  (and (<= (abs (lv611:rorient a b p)) (* 0.001 (max 1.0 (distance a b))))
       (<= (- (min (car a) (car b)) 0.001) (car p) (+ (max (car a) (car b)) 0.001))
       (<= (- (min (cadr a) (cadr b)) 0.001) (cadr p) (+ (max (cadr a) (cadr b)) 0.001))))
(defun lv611:rinside (p ring / a b y inside on)
  (setq a (last ring) y (cadr p))
  (foreach b ring
    (cond ((lv611:ron p a b) (setq on T))
          ((or (and (<= (cadr a) y) (< y (cadr b)) (> (lv611:rorient a b p) 0.0))
               (and (<= (cadr b) y) (< y (cadr a)) (< (lv611:rorient a b p) 0.0)))
           (setq inside (not inside))))
    (setq a b))
  (and inside (not on)))
(defun lv611:rcross (a b u v)
  (or (lv611:ron a u v) (lv611:ron b u v) (lv611:ron u a b) (lv611:ron v a b)
      (and (< (* (lv611:rorient a b u) (lv611:rorient a b v)) 0.0)
           (< (* (lv611:rorient u v a) (lv611:rorient u v b)) 0.0))))
(defun lv611:rsimple (p / ok a b u v spans edge)
  (setq ok (and (>= (length p) 3) (<= (length p) 256) (> (abs (lv611:rarea p)) 0.01))
        a (last p))
  (foreach b p
    (if (lv611:req a b) (setq ok nil))
    (if ok (foreach edge spans
      (setq u (car edge) v (cadr edge))
      (if (cond ((lv611:req v a) (or (lv611:ron b u a) (lv611:ron u a b)))
                ((lv611:req u b) (or (lv611:ron a b v) (lv611:ron v a b)))
                (T (lv611:rcross a b u v)))
        (setq ok nil))))
    (setq spans (cons (list a b) spans) a b))
  ok)

(defun lv611:rsegments (paths / seg path a b ax x y n bad)
  (setq n 0)
  (foreach path paths
    (setq a (caadr path))
    (foreach b (cdadr path)
      (if (not (lv611:req a b))
        (progn
          (setq ax (cond ((lv611:req (cadr a) (cadr b)) 0)
                         ((lv611:req (car a) (car b)) 1)))
          (if (and ax (< n 500))
            (progn
              (setq x (nth ax a) y (nth ax b) n (1+ n)
                    seg (cons (list ax (nth (- 1 ax) a) (min x y) (max x y)) seg)))
            (setq bad T))))
      (setq a b)))
  (if (not bad) seg))

; Require the same clear span, with opposing collinear ends on multiple
; wall faces. Collapse repeated finish / structure faces to one opening.
(defun lv611:rbridges (seg / a b x lo hi axis c next holes)
  (foreach a seg
    (setq axis (car a) c (cadr a) lo (cadddr a) hi nil)
    (foreach b seg
      (if (and (= axis (car b)) (lv611:req c (cadr b)) (> (cadddr b) (+ lo 0.001)))
        (progn
          (setq x (caddr b))
          (if (or (null hi) (< x hi)) (setq hi x)))))
    (if (and hi (<= 450.0 (- hi lo) 3000.0))
      (progn
        (setq next nil)
        (foreach b holes
          (if (and (= axis (car b)) (lv611:req lo (nth 3 b)) (lv611:req hi (nth 4 b))
                   (<= (- (max c (caddr b)) (min c (cadr b))) 450.0))
            (setq next b)))
        (if next
          (setq holes (subst (list axis (min c (cadr next)) (max c (caddr next)) lo hi) next holes))
          (setq holes (cons (list axis c c lo hi) holes))))))
  (setq next nil)
  (foreach b holes
    (if (>= (- (caddr b) (cadr b)) 30.0) (setq next (cons b next))))
  next)
(defun lv611:rgaps (paths) (lv611:rbridges (lv611:rsegments paths)))
(defun lv611:rseal (seg / gap ax lo hi)
  (foreach gap (lv611:rbridges seg)
    (setq ax (car gap) lo (nth 3 gap) hi (nth 4 gap)
          seg (cons (list ax (cadr gap) lo hi) (cons (list ax (caddr gap) lo hi) seg))))
  seg)

; Move to the nearest intersection or run end in a compass direction.
; Traverse a bounded CCW face by preferring left turns at wall junctions.
(defun lv611:rstep (p dir seg / axis c pos sign reach crossing z x lo hi d)
  (setq axis (rem dir 2) c (nth (- 1 axis) p) pos (nth axis p)
        sign (if (< dir 2) 1.0 -1.0))
  (foreach z seg
    (setq x (cadr z) lo (caddr z) hi (cadddr z))
    (if (= axis (car z))
      (if (and (lv611:req x c) (<= (- lo 0.001) pos (+ hi 0.001)))
        (progn
          (setq d (* sign (- (if (> sign 0.0) hi lo) pos)))
          (if (and (> d 0.001) (or (null reach) (< d reach))) (setq reach d))))
      (if (<= (- lo 0.001) c (+ hi 0.001))
        (progn
          (setq d (* sign (- x pos)))
          (if (and (> d 0.001) (or (null crossing) (< d crossing))) (setq crossing d))))))
  (if reach
    (lv611:rxy axis c (+ pos (* sign (if crossing (min crossing reach) reach))))))
(defun lv611:rface (p seg / x y west z start q nxt dir turn ring done budget)
  (setq x (car p) y (cadr p) dir 3 budget 256)
  (foreach z seg
    (if (and (= 1 (car z)) (< (cadr z) x) (< (caddr z) y) (<= y (cadddr z))
             (or (null west) (> (cadr z) west)))
      (setq west (cadr z))))
  (if west (setq start (lv611:rstep (list west y) dir seg) q start))
  (while (and q (not done) (> budget 0))
    (setq ring (cons q ring) budget (1- budget) nxt nil)
    (foreach turn '(1 0 3)
      (if (and (not nxt) (setq nxt (lv611:rstep q (rem (+ dir turn) 4) seg)))
        (setq dir (rem (+ dir turn) 4))))
    (setq q nxt done (and q (lv611:req q start))))
  (if (and done (setq ring (reverse ring)) (> (lv611:rarea ring) 0.01)
           (lv611:rsimple ring) (lv611:rinside p ring))
    ring))

(defun lv611:trace (labels paths closed / seg loops rec ring label pt candidate best area size other count result method)
  (if (and (<= (length labels) 128) (<= (length closed) 500))
    (progn
      (setq seg (lv611:rseal (lv611:rsegments paths)))
      (foreach rec closed
        (setq ring (cadr rec))
        (if (and ring (lv611:req (car ring) (last ring))) (setq ring (cdr ring)))
        (if (lv611:rsimple ring)
          (setq loops (cons (if (> (lv611:rarea ring) 0.0) ring (reverse ring)) loops))))
      (foreach label labels
        (setq pt (cadr label) best nil size nil count 0 method "closed")
        (foreach candidate loops
          (if (lv611:rinside pt candidate)
            (progn
              (setq area (lv611:rarea candidate))
              (cond ((or (null size) (< area (- size 0.01))) (setq best candidate size area))
                    ((equal size area 0.01) (setq best nil))))))
        (if (and (null size) seg) (setq best (lv611:rface pt seg) method "walls"))
        (if best
          (progn
            (foreach other labels (if (lv611:rinside (cadr other) best) (setq count (1+ count))))
            (if (= count 1) (setq result (cons (list (car label) pt (caddr label) best method) result))))))
      (reverse result))))
