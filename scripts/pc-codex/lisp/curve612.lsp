; 06-12. Work in the entity plane before the containing INSERT transformation.
; Arc interpolation is an estimate, never the legal or exact circular area.
; Each chord subtends <= 360/44 degrees. Preserve source endpoints exactly.
(defun lv612:closed (d / kind flags)
  (setq kind (cdr (assoc 0 d)) flags (cdr (assoc 70 d)))
  (or (= kind "CIRCLE")
      (and (= kind "ELLIPSE") (equal (lv613:e-sweep d) (* 2.0 pi) 1.0e-9))
      (and (= kind "SPLINE") (numberp flags) (/= 0 (logand 3 flags)))
      (and (= kind "LWPOLYLINE") flags (= 1 (logand 1 flags)))))
(defun lv612:curved (d / r yes)
  (setq yes (member (cdr (assoc 0 d)) '("CIRCLE" "ARC" "SPLINE" "ELLIPSE")))
  (if (= (cdr (assoc 0 d)) "LWPOLYLINE")
    (foreach r d (if (and (= (car r) 42) (/= (cdr r) 0.0)) (setq yes T))))
  (if yes T))
(defun lv612:planar (p)
  (and (numberp (car p)) (numberp (cadr p))
       (or (not (caddr p)) (equal 0.0 (caddr p) 0.001))))
(defun lv612:rot (c u v a)
  (list (+ (car c) (- (* u (cos a)) (* v (sin a))))
        (+ (cadr c) (* u (sin a)) (* v (cos a)))))
; Add the initial point and any interior samples to a reversed list.
(defun lv612:arc-verts (pts c a sweep / n i u v)
  (setq n (max 1 (fix (+ 0.999999999 (* 22.0 (/ (abs sweep) pi)))))
        u (- (car a) (car c)) v (- (cadr a) (cadr c)) i 1 pts (cons a pts))
  (repeat (1- n)
    (setq pts (cons (lv612:rot c u v (* sweep (/ (float i) n))) pts) i (1+ i)))
  pts)
(defun lv612:bulge (pts a b k / f c)
  (if (equal k 0.0 1.0e-10)
    (cons a pts)
    (progn
      (setq f (/ (- 1.0 (* k k)) (* 4.0 k))
            c (list (- (* 0.5 (+ (car a) (car b))) (* f (- (cadr b) (cadr a))))
                    (+ (* 0.5 (+ (cadr a) (cadr b))) (* f (- (car b) (car a))))))
      (lv612:arc-verts pts c a (* 4.0 (atan k))))))
(defun lv612:poly (d / closed good item start p q k pts n)
  (setq closed (lv612:closed d) good T k 0.0 n 0)
  (foreach item d
    (cond
      ((= (car item) 10)
       (setq q (list (cadr item) (caddr item)) n (1+ n))
       (if (or (not (lv612:planar (cdr item))) (> n 256) (> (length pts) 256)) (setq good nil))
       (if (and good p)
         (cond ((not (lv611:req p q)) (setq pts (lv612:bulge pts p q k)))
               ((/= k 0.0) (setq good nil))))
       (if (not start) (setq start q))
       (setq p q k 0.0))
      ((= (car item) 42) (setq k (cdr item)))))
  (if (and good pts)
    (progn
      (cond ((not closed) (setq pts (cons p pts)))
            ((not (lv611:req p start)) (setq pts (lv612:bulge pts p start k)))
            ((/= k 0.0) (setq good nil)))
      (if (and good (<= (if closed 3 2) (length pts) 256)) (reverse pts)))))
(defun lv612:points (d / kind)
  (setq kind (cdr (assoc 0 d)))
  (cond ((= kind "SPLINE") (lv613:spline d))
        ((= kind "ELLIPSE") (lv613:ellipse d))
        (T (lv612:basic-points d))))
(defun lv612:basic-points (d / kind a b radius center ang sweep pts)
  (setq kind (cdr (assoc 0 d)) a (cdr (assoc 10 d)) b (cdr (assoc 11 d)))
  (if (and (or (not (assoc 210 d)) (equal (cdr (assoc 210 d)) '(0.0 0.0 1.0) 0.000001))
           (or (not (assoc 38 d)) (equal (cdr (assoc 38 d)) 0.0 0.001))
           (lv612:planar a))
    (cond
      ((= kind "LWPOLYLINE") (lv612:poly d))
      ((and (= kind "LINE") (lv612:planar b) (not (lv611:req a b)))
       (list (list (car a) (cadr a)) (list (car b) (cadr b))))
      ((and (member kind '("ARC" "CIRCLE")) (setq radius (cdr (assoc 40 d))) (> radius 0.001))
       (setq center (list (car a) (cadr a)))
       (if (= kind "CIRCLE")
         (reverse (lv612:arc-verts nil center (list (+ (car a) radius) (cadr a)) (* 2.0 pi)))
         (if (and (setq ang (cdr (assoc 50 d))) (setq sweep (cdr (assoc 51 d))))
           (progn
             (setq sweep (- sweep ang))
             (if (< sweep 0.0) (setq sweep (+ (* 2.0 pi) sweep)))
             (if (and (> sweep 0.0) (< sweep (* 2.0 pi)))
               (progn
                 (setq pts (lv612:arc-verts nil center (lv612:rot center radius 0.0 ang) sweep))
                 (reverse (cons (lv612:rot center radius 0.0 (+ ang sweep)) pts)))))))))))
(defun lv612:frame-width (pts / a b c d u v)
  (if (= (length pts) 4)
    (progn
      (setq a (car pts) b (cadr pts) c (caddr pts) d (cadddr pts)
            u (distance a b) v (distance b c))
      (if (and (>= (max u v) 350.0) (<= 40.0 (min u v) 500.0)
               (> (max u v) (* 2.0 (min u v)))
               (lv611:req u (distance c d)) (lv611:req v (distance d a))
               (lv611:req (distance a c) (distance b d)) (lv611:rsimple pts))
        (max u v)))))

; Preserve the 06-11 paired-gap rules for axis-aligned portions of mixed plans.
(defun lv612:spans (paths / path a b ax edges seg n oblique)
  (setq n 0)
  (foreach path paths
    (setq a (caadr path))
    (foreach b (cdadr path)
      (if (not (lv611:req a b))
        (progn
          (setq n (1+ n))
          (if (<= n 500)
            (progn
              (setq edges (cons (list a b) edges)
                    ax (cond ((lv611:req (cadr a) (cadr b)) 0) ((lv611:req (car a) (car b)) 1)))
              (if ax
                (setq seg (cons (list ax (nth (- 1 ax) a) (min (nth ax a) (nth ax b))
                                       (max (nth ax a) (nth ax b))) seg))
                (setq oblique T))))))
      (setq a b)))
  (if (<= n 500) (list edges seg oblique)))
(defun lv612:rgaps (paths) (lv611:rbridges (cadr (lv612:spans paths))))
(defun lv612:sealed (bundle / edges gap axis c)
  (setq edges (car bundle))
  (foreach gap (lv611:rbridges (cadr bundle))
    (setq axis (car gap))
    (foreach c (list (cadr gap) (caddr gap))
      (setq edges (cons (list (lv611:rxy axis c (nth 3 gap)) (lv611:rxy axis c (nth 4 gap))) edges))))
  edges)

; Find the first intersection, including collinear T junctions. Never jump a gap.
(defun lv612:advance (a b edges / edge u v q len hit pt dist)
  (setq hit b len (distance a b))
  (foreach edge edges
    (setq u (car edge) v (cadr edge))
    (if (and (<= (min (car a) (car b)) (+ 0.001 (max (car u) (car v))))
             (>= (max (car a) (car b)) (- (min (car u) (car v)) 0.001))
             (<= (min (cadr a) (cadr b)) (+ 0.001 (max (cadr u) (cadr v))))
             (>= (max (cadr a) (cadr b)) (- (min (cadr u) (cadr v)) 0.001)))
      (progn
        (setq q (inters a b u v T))
        (foreach pt (if q (list (list (car q) (cadr q))) edge)
          (if (and (< 0.001 (setq dist (distance a pt)) (- len 0.001)) (lv611:ron pt a b))
            (setq hit pt len dist))))))
  hit)
; Choose the leftmost outgoing edge other than the reverse of the arrival.
(defun lv612:turn (prev p edges / x y edge q cross dot theta best hit)
  (setq x (- (car p) (car prev)) y (- (cadr p) (cadr prev)))
  (foreach edge edges
    (if (lv611:ron p (car edge) (cadr edge))
      (foreach q edge
        (if (not (lv611:req p q))
          (progn
            (setq cross (lv611:rorient prev p q)
                  dot (+ (* x (- (car q) (car p))) (* y (- (cadr q) (cadr p)))))
            (if (or (> dot 0.0) (> (abs cross) (* 0.001 (max (distance prev p) (distance p q)))))
              (progn
                (setq theta (if (equal dot 0.0 1.0e-10) (* pi 0.5) (atan (/ (abs cross) (abs dot)))))
                (if (< dot 0.0) (setq theta (- pi theta)))
                (if (< cross 0.0) (setq theta (- theta)))
                (if (or (not best) (> theta best)) (setq best theta hit q)))))))))
  (if hit (lv612:advance p hit edges)))
(defun lv612:face (pt edges / edge a b low high y west x seed start target prev cur nxt budget ring)
  (setq y (cadr pt))
  (foreach edge edges
    (setq a (car edge) b (cadr edge))
    (if (< (cadr a) (cadr b)) (setq low a high b) (setq low b high a))
    (if (and (< (cadr low) y) (<= y (cadr high)))
      (progn
        (setq x (+ (car low) (* (- (car high) (car low)) (/ (* 1.0 (- y (cadr low))) (- (cadr high) (cadr low))))))
        (if (and (< x (car pt)) (or (not west) (> x west))) (setq west x seed high target low)))))
  (if west
    (progn
      (setq start (lv612:advance (list west y) seed edges)
            prev start cur (lv612:advance start target edges) ring (list start) budget 47)
      (while (and cur (not (lv611:req cur start)) (> budget 0))
        (setq ring (cons cur ring) budget (1- budget)
              nxt (lv612:turn prev cur edges) prev cur cur nxt))
      (if (and cur (lv611:req cur start) (setq ring (reverse ring))
               (> (lv611:rarea ring) 0.01) (lv611:rsimple ring) (lv611:rinside pt ring))
        ring))))

(defun lv612:trace (labels paths closed / bundle edges loops row pts resolved label pt hit rec result covered ring count)
  (if (and (<= (length labels) 128) (<= (length closed) 500))
    (progn
      (setq bundle (lv612:spans paths))
      (if (not (caddr bundle))
        (lv611:trace labels paths closed)
        (progn
          (setq edges (lv612:sealed bundle) resolved (lv611:trace labels nil closed))
          (foreach row closed (if (>= (length (cadr row)) 3) (setq loops (cons (cadr row) loops))))
          (foreach label labels
            (setq hit nil covered nil pt (cadr label))
            (foreach rec resolved (if (equal (caddr rec) (caddr label)) (setq hit rec)))
            ; Ambiguous closed-loop labels must not fall back to wall inference.
            (foreach pts loops (if (lv611:rinside pt pts) (setq covered T)))
            (if (and (not hit) (not covered) (setq ring (lv612:face pt edges)))
              (progn
                (setq count 0)
                (foreach row labels (if (lv611:rinside (cadr row) ring) (setq count (1+ count))))
                (if (= count 1)
                  (setq hit (list (car label) pt (caddr label) ring
                    (if (lv612:slope (cons (last ring) ring)) "curve" "walls"))))))
            (if hit (setq result (cons hit result))))
          (reverse result))))))
