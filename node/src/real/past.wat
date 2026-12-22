;; Attention over the words already read, two numbers at a time, in the same order as plain JavaScript.
;;
;; A floating-point sum depends on the order of its additions, so nothing here reorders one. `score` works out eight sums
;; side by side, one for each of eight words, and every sum still adds its own terms first to last. `mix` adds the words
;; to the answer one after another, and only the places of the answer, which never meet, go side by side.
;; Multiply and add stay two steps, each rounded once: the fused kind gives other bits and not every machine has it.
(module
  (memory (export "mem") 1 65536)

  ;; out[8b + j] = sum over d of q[d] * k[b][d][j], for every block b. q and out are float64, k is float32.
  (func (export "score") (param $q i32) (param $k i32) (param $n i32) (param $blocks i32) (param $out i32)
    (local $d i32) (local $end i32) (local $x v128) (local $a v128) (local $b v128) (local $c v128) (local $e v128)
    (local.set $end (i32.add (local.get $q) (i32.shl (local.get $n) (i32.const 3))))
    (loop $bl
      (local.set $a (v128.const f64x2 0 0))
      (local.set $b (v128.const f64x2 0 0))
      (local.set $c (v128.const f64x2 0 0))
      (local.set $e (v128.const f64x2 0 0))
      (local.set $d (local.get $q))
      (loop $dl
        (local.set $x (v128.load64_splat (local.get $d)))
        (local.set $a (f64x2.add (local.get $a) (f64x2.mul (local.get $x) (f64x2.promote_low_f32x4 (v128.load64_zero (local.get $k))))))
        (local.set $b (f64x2.add (local.get $b) (f64x2.mul (local.get $x) (f64x2.promote_low_f32x4 (v128.load64_zero offset=8 (local.get $k))))))
        (local.set $c (f64x2.add (local.get $c) (f64x2.mul (local.get $x) (f64x2.promote_low_f32x4 (v128.load64_zero offset=16 (local.get $k))))))
        (local.set $e (f64x2.add (local.get $e) (f64x2.mul (local.get $x) (f64x2.promote_low_f32x4 (v128.load64_zero offset=24 (local.get $k))))))
        (local.set $k (i32.add (local.get $k) (i32.const 32)))
        (br_if $dl (i32.lt_u (local.tee $d (i32.add (local.get $d) (i32.const 8))) (local.get $end))))
      (v128.store (local.get $out) (local.get $a))
      (v128.store offset=16 (local.get $out) (local.get $b))
      (v128.store offset=32 (local.get $out) (local.get $c))
      (v128.store offset=48 (local.get $out) (local.get $e))
      (local.set $out (i32.add (local.get $out) (i32.const 64)))
      (br_if $bl (local.tee $blocks (i32.sub (local.get $blocks) (i32.const 1))))))

  ;; out[d] = out[d] + p[0] * v[0][d] + p[1] * v[1][d] + ..., added in that order. p and out are float64, v is float32.
  (func (export "mix") (param $p i32) (param $v i32) (param $n i32) (param $count i32) (param $out i32)
    (local $row i32) (local $d i32) (local $end i32) (local $w i32) (local $a v128)
    (local $p0 v128) (local $p1 v128) (local $p2 v128) (local $p3 v128) (local $r2 i32) (local $r3 i32)
    (local.set $row (i32.shl (local.get $n) (i32.const 2)))
    (local.set $r2 (i32.shl (local.get $row) (i32.const 1)))
    (local.set $r3 (i32.add (local.get $r2) (local.get $row)))
    (local.set $end (i32.add (local.get $out) (i32.shl (local.get $n) (i32.const 3))))
    (block $fours
      (loop $l
        (br_if $fours (i32.lt_u (local.get $count) (i32.const 4)))
        (local.set $p0 (v128.load64_splat (local.get $p)))
        (local.set $p1 (v128.load64_splat offset=8 (local.get $p)))
        (local.set $p2 (v128.load64_splat offset=16 (local.get $p)))
        (local.set $p3 (v128.load64_splat offset=24 (local.get $p)))
        (local.set $d (local.get $out))
        (local.set $w (local.get $v))
        (loop $dl
          (local.set $a (v128.load (local.get $d)))
          (local.set $a (f64x2.add (local.get $a) (f64x2.mul (local.get $p0) (f64x2.promote_low_f32x4 (v128.load64_zero (local.get $w))))))
          (local.set $a (f64x2.add (local.get $a) (f64x2.mul (local.get $p1) (f64x2.promote_low_f32x4 (v128.load64_zero (i32.add (local.get $w) (local.get $row)))))))
          (local.set $a (f64x2.add (local.get $a) (f64x2.mul (local.get $p2) (f64x2.promote_low_f32x4 (v128.load64_zero (i32.add (local.get $w) (local.get $r2)))))))
          (local.set $a (f64x2.add (local.get $a) (f64x2.mul (local.get $p3) (f64x2.promote_low_f32x4 (v128.load64_zero (i32.add (local.get $w) (local.get $r3)))))))
          (v128.store (local.get $d) (local.get $a))
          (local.set $w (i32.add (local.get $w) (i32.const 8)))
          (br_if $dl (i32.lt_u (local.tee $d (i32.add (local.get $d) (i32.const 16))) (local.get $end))))
        (local.set $p (i32.add (local.get $p) (i32.const 32)))
        (local.set $v (i32.add (local.get $v) (i32.shl (local.get $row) (i32.const 2))))
        (local.set $count (i32.sub (local.get $count) (i32.const 4)))
        (br $l)))
    (block $done
      (loop $l
        (br_if $done (i32.eqz (local.get $count)))
        (local.set $p0 (v128.load64_splat (local.get $p)))
        (local.set $d (local.get $out))
        (loop $dl
          (v128.store (local.get $d) (f64x2.add (v128.load (local.get $d)) (f64x2.mul (local.get $p0) (f64x2.promote_low_f32x4 (v128.load64_zero (local.get $v))))))
          (local.set $v (i32.add (local.get $v) (i32.const 8)))
          (br_if $dl (i32.lt_u (local.tee $d (i32.add (local.get $d) (i32.const 16))) (local.get $end))))
        (local.set $p (i32.add (local.get $p) (i32.const 8)))
        (local.set $count (i32.sub (local.get $count) (i32.const 1)))
        (br $l)))))
