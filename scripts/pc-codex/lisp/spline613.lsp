; 06-13. SPLINE control points and ellipse axes are stored in drawing
; coordinates. Evaluate them before composing any block / array transform.
; No command dispatch, database edits or external curve evaluator.
(defun lv613:e-sweep (d / a b delta turn)
  (setq a (cdr (assoc 41 d)) b (cdr (assoc 42 d)) turn (* 2.0 pi))
  (if (and (numberp a) (numberp b))
    (progn
      (setq delta (- b a))
      (cond ((equal (abs delta) turn 1.0e-9) turn)
            ((and (> delta 0.0) (< delta turn)) delta)
            ((and (< delta 0.0) (> delta (- turn))) (+ turn delta))))))
(defun lv613:ellipse (d / p u n ratio start sweep closed steps k th ca sa pts)
  (setq p (cdr (assoc 10 d)) u (cdr (assoc 11 d)) n (cdr (assoc 210 d))
        ratio (cdr (assoc 40 d)) start (cdr (assoc 41 d)))
  (if (and (lv612:planar p) (lv612:planar u) (numberp ratio) (< 0.0 ratio)
           (> (* (min 1.0 ratio) (distance '(0.0 0.0) u)) 0.001)
           (or (not n) (equal n '(0.0 0.0 1.0) 1.0e-6)
                       (equal n '(0.0 0.0 -1.0) 1.0e-6))
           (setq sweep (lv613:e-sweep d)))
    (progn
      (if (and n (< (caddr n) 0.0)) (setq ratio (- ratio)))
      (setq closed (lv612:closed d) k 0
            steps (if closed 48 (max 2 (min 35 (fix (+ 0.999999 (* 24.0 (/ sweep pi))))))))
      (repeat (if closed steps (1+ steps))
        (setq th (+ start (* sweep (/ (float k) steps))) ca (cos th) sa (* ratio (sin th))
              pts (cons (list (+ (car p) (- (* ca (car u)) (* sa (cadr u))))
                              (+ (cadr p) (+ (* ca (cadr u)) (* sa (car u))))) pts)
              k (1+ k)))
      (reverse pts))))

; Extract a validated local B-spline net. Respect knot multiplicities,
; reject discontinuities and never silently drop a nonplanar control point.
(defun lv613:s-net (d / order knots weights pts rec base ok n weight net)
  (setq order (cdr (assoc 71 d))
        ok (and (eq (type order) 'INT) (<= 1 order 25)))
  (foreach rec d
    (cond
      ((= (car rec) 10)
       (if (lv612:planar (cdr rec)) (setq pts (cons (cdr rec) pts)) (setq ok nil)))
      ((= (car rec) 40)
       (if (and (numberp (cdr rec)) (or (not knots) (>= (cdr rec) (car knots))))
         (setq knots (cons (float (cdr rec)) knots)) (setq ok nil)))
      ((= (car rec) 41)
       (if (and (numberp (cdr rec)) (> (cdr rec) 0.0))
         (setq weights (cons (float (cdr rec)) weights)) (setq ok nil)))))
  (setq n (length pts))
  (if (and ok (< order n) (<= n 256) (= (length knots) (+ n order 1))
           (or (not weights) (= n (length weights))))
    (progn
      (foreach base pts
        (setq weight (if weights (car weights) 1.0)
              net (cons (list (* weight (car base)) (* weight (cadr base)) weight) net)
              weights (cdr weights)))
      (list order (reverse knots) net))))
(defun lv613:s-mix (a b f / g)
  (setq g (- 1.0 f))
  (list (+ (* g (car a)) (* f (car b)))
        (+ (* g (cadr a)) (* f (cadr b)))
        (+ (* g (caddr a)) (* f (caddr b)))))
; Homogeneous de Boor on a specified nonzero knot interval. Retain the
; correct one-sided limit when a parameter lands exactly on a repeated knot.
(defun lv613:s-point (data span param / degree knots net first row col delta prev next lo hi alpha w)
  (setq degree (car data) knots (cadr data) net (caddr data)
        first (- span degree) col span)
  (repeat (1+ degree)
    (setq prev (cons (nth col net) prev) col (1- col)))
  (setq row 1)
  (repeat degree
    (setq col (+ first row) next nil)
    (while (cdr prev)
      (setq lo (nth col knots) hi (nth (+ col (- degree row) 1) knots)
            alpha (/ (- param lo) (- hi lo))
            next (cons (lv613:s-mix (car prev) (cadr prev) alpha) next)
            col (1+ col) prev (cdr prev)))
    (setq prev (reverse next) row (1+ row)))
  (setq w (caddar prev))
  (list (/ (caar prev) w) (/ (cadar prev) w)))

; Track the largest deviation from linear interpolation at quarter points.
; A midpoint-only error estimate can miss the inflection of an S curve.
(defun lv613:s-slice (data span lo hi a b / frac pt err mid)
  (setq err 0.0)
  (foreach frac '(0.25 0.5 0.75)
    (setq pt (lv613:s-point data span (+ lo (* frac (- hi lo))))
          err (max err (distance pt (list (+ (car a) (* frac (- (car b) (car a))))
                                          (+ (cadr a) (* frac (- (cadr b) (cadr a))))))))
    (if (= frac 0.5) (setq mid pt)))
  (list err span lo hi a b mid))
(defun lv613:s-refine (data parts / best piece lo mid hi span p split)
  (foreach piece parts
    (if (or (not best) (> (car piece) (car best))) (setq best piece)))
  (if (and best (> (car best) 0.05))
    (progn
      (setq span (cadr best) lo (caddr best) hi (cadddr best)
            mid (+ lo (* 0.5 (- hi lo))) p (nth 6 best))
      (foreach piece parts
        (if (equal piece best)
          (setq split (cons (lv613:s-slice data span lo mid (nth 4 best) p) split)
                split (cons (lv613:s-slice data span mid hi p (nth 5 best)) split))
          (setq split (cons piece split))))
      (reverse split))))
(defun lv613:spline (d / data knots span closed budget parts lo hi a b valid more pts piece)
  (if (setq data (lv613:s-net d))
    (progn
      (setq knots (cadr data) span (car data) closed (lv612:closed d)
            valid T budget (if closed 48 35))
      (while (and valid (< span (length (caddr data))))
        (setq lo (nth span knots) hi (nth (1+ span) knots))
        (if (> hi lo)
          (progn
            (setq a (lv613:s-point data span lo))
            (if (or (and b (not (lv611:req b a))) (>= (length parts) budget))
              (setq valid nil)
              (setq b (lv613:s-point data span hi)
                    parts (cons (lv613:s-slice data span lo hi a b) parts)))))
        (setq span (1+ span)))
      (if (and valid parts (setq parts (reverse parts))
               (or (not closed) (lv611:req b (nth 4 (car parts)))))
        (progn
          (while (and (< (length parts) budget) (setq more (lv613:s-refine data parts)))
            (setq parts more))
          (foreach piece parts
            (if (not (lv611:req (nth 4 piece) (nth 5 piece)))
              (setq pts (cons (nth 4 piece) pts))))
          (if (not closed) (setq pts (cons b pts)))
          (if (>= (length pts) (if closed 3 2)) (reverse pts)))))))
