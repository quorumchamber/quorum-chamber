;; Looking back over what a conversation keeps (notes.ts), four float32 numbers at a time.
;;
;; Every head looks at the same notes, eight words to a block: [place][word]. A sum in float32 depends on the order of its
;; additions, so each keeps its own: the score of a word adds its places first to last, and a place of the answer adds up in
;; eight sums, one for each word of a block, every one of them block after block. Multiply and add are one step, rounded once, as
;; native.c does them on a server. Here that takes a detour through float64, where the product is exact and only a sum that comes
;; to lie halfway between two float32s, one in hundreds of millions, could be rounded the other way.
(module
  (memory (export "mem") 1 65536)

  ;; a + x * y
  (func $fused (param $a v128) (param $x v128) (param $y v128) (result v128)
    (i8x16.shuffle 0 1 2 3 4 5 6 7 16 17 18 19 20 21 22 23
      (f32x4.demote_f64x2_zero (f64x2.add (f64x2.promote_low_f32x4 (local.get $a)) (f64x2.mul (f64x2.promote_low_f32x4 (local.get $x)) (f64x2.promote_low_f32x4 (local.get $y)))))
      (f32x4.demote_f64x2_zero (f64x2.add (f64x2.promote_low_f32x4 (call $high (local.get $a))) (f64x2.mul (f64x2.promote_low_f32x4 (call $high (local.get $x))) (f64x2.promote_low_f32x4 (call $high (local.get $y))))))))
  (func $high (param $v v128) (result v128)
    (i8x16.shuffle 8 9 10 11 12 13 14 15 8 9 10 11 12 13 14 15 (local.get $v) (local.get $v)))

  ;; out[8b + j] = sum over d of q[d] * k[b][d][j], for every block b.
  (func (export "score") (param $q i32) (param $k i32) (param $n i32) (param $blocks i32) (param $out i32)
    (local $d i32) (local $end i32) (local $x v128) (local $a v128) (local $b v128)
    (local.set $end (i32.add (local.get $q) (i32.shl (local.get $n) (i32.const 2))))
    (loop $bl
      (local.set $a (v128.const f32x4 0 0 0 0))
      (local.set $b (v128.const f32x4 0 0 0 0))
      (local.set $d (local.get $q))
      (loop $dl
        (local.set $x (v128.load32_splat (local.get $d)))
        (local.set $a (call $fused (local.get $a) (local.get $x) (v128.load (local.get $k))))
        (local.set $b (call $fused (local.get $b) (local.get $x) (v128.load offset=16 (local.get $k))))
        (local.set $k (i32.add (local.get $k) (i32.const 32)))
        (br_if $dl (i32.lt_u (local.tee $d (i32.add (local.get $d) (i32.const 4))) (local.get $end))))
      (v128.store (local.get $out) (local.get $a))
      (v128.store offset=16 (local.get $out) (local.get $b))
      (local.set $out (i32.add (local.get $out) (i32.const 32)))
      (br_if $bl (local.tee $blocks (i32.sub (local.get $blocks) (i32.const 1))))))

  ;; sums[d][j] = sums[d][j] + p[8b + j] * k[b][d][j], block after block, for the first `wide` of a word's n places.
  (func (export "mix") (param $p i32) (param $k i32) (param $n i32) (param $wide i32) (param $blocks i32) (param $sums i32)
    (local $d i32) (local $w i32) (local $end i32) (local $a v128) (local $b v128)
    (local.set $end (i32.add (local.get $sums) (i32.shl (local.get $wide) (i32.const 5))))
    (loop $bl
      (local.set $a (v128.load (local.get $p)))
      (local.set $b (v128.load offset=16 (local.get $p)))
      (local.set $d (local.get $sums))
      (local.set $w (local.get $k))
      (loop $dl
        (v128.store (local.get $d) (call $fused (v128.load (local.get $d)) (local.get $a) (v128.load (local.get $w))))
        (v128.store offset=16 (local.get $d) (call $fused (v128.load offset=16 (local.get $d)) (local.get $b) (v128.load offset=16 (local.get $w))))
        (local.set $w (i32.add (local.get $w) (i32.const 32)))
        (br_if $dl (i32.lt_u (local.tee $d (i32.add (local.get $d) (i32.const 32))) (local.get $end))))
      (local.set $p (i32.add (local.get $p) (i32.const 32)))
      (local.set $k (i32.add (local.get $k) (i32.shl (local.get $n) (i32.const 5))))
      (br_if $bl (local.tee $blocks (i32.sub (local.get $blocks) (i32.const 1)))))))
