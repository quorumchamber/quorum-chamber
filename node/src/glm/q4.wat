;; 4-bit matmul for GLM-5.2 seats. Integers from end to end.
;;
;; A row is `cols` weights of 4 bits (-7..7) in blocks of 64, with one unsigned 16-bit scale per block. Inputs are
;; 12-bit integers in int16. In 16 bytes the low nibbles are weights 0-15 and the high nibbles 16-31.
;; Two products of 7 x 2047 still fit in int16, so pairs are added before widening. A block's sum is at most
;; 64 x 7 x 2047 = 917,056; times 65,535, times 96 blocks, is under 2^43: an int64 that a float64 holds exactly.
(module
  (memory (export "mem") 1 65536)

  (func $row (param $w i32) (param $s i32) (param $x i32) (param $blocks i32) (result f64)
    (local $acc v128) (local $sum v128) (local $v v128) (local $n v128) (local $k v128)
    (loop $b
      (local.set $v (v128.load (local.get $w)))
      (local.set $n (i8x16.shr_s (i8x16.shl (local.get $v) (i32.const 4)) (i32.const 4)))
      (local.set $sum (i32x4.extadd_pairwise_i16x8_s (i16x8.add
        (i16x8.mul (i16x8.extend_low_i8x16_s (local.get $n)) (v128.load (local.get $x)))
        (i16x8.mul (i16x8.extend_high_i8x16_s (local.get $n)) (v128.load offset=16 (local.get $x))))))
      (local.set $n (i8x16.shr_s (local.get $v) (i32.const 4)))
      (local.set $sum (i32x4.add (local.get $sum) (i32x4.extadd_pairwise_i16x8_s (i16x8.add
        (i16x8.mul (i16x8.extend_low_i8x16_s (local.get $n)) (v128.load offset=32 (local.get $x)))
        (i16x8.mul (i16x8.extend_high_i8x16_s (local.get $n)) (v128.load offset=48 (local.get $x)))))))
      (local.set $v (v128.load offset=16 (local.get $w)))
      (local.set $n (i8x16.shr_s (i8x16.shl (local.get $v) (i32.const 4)) (i32.const 4)))
      (local.set $sum (i32x4.add (local.get $sum) (i32x4.extadd_pairwise_i16x8_s (i16x8.add
        (i16x8.mul (i16x8.extend_low_i8x16_s (local.get $n)) (v128.load offset=64 (local.get $x)))
        (i16x8.mul (i16x8.extend_high_i8x16_s (local.get $n)) (v128.load offset=80 (local.get $x)))))))
      (local.set $n (i8x16.shr_s (local.get $v) (i32.const 4)))
      (local.set $sum (i32x4.add (local.get $sum) (i32x4.extadd_pairwise_i16x8_s (i16x8.add
        (i16x8.mul (i16x8.extend_low_i8x16_s (local.get $n)) (v128.load offset=96 (local.get $x)))
        (i16x8.mul (i16x8.extend_high_i8x16_s (local.get $n)) (v128.load offset=112 (local.get $x)))))))
      (local.set $k (i32x4.splat (i32.load16_u (local.get $s))))
      (local.set $acc (i64x2.add (local.get $acc) (i64x2.add
        (i64x2.extmul_low_i32x4_s (local.get $sum) (local.get $k))
        (i64x2.extmul_high_i32x4_s (local.get $sum) (local.get $k)))))
      (local.set $w (i32.add (local.get $w) (i32.const 32)))
      (local.set $s (i32.add (local.get $s) (i32.const 2)))
      (local.set $x (i32.add (local.get $x) (i32.const 128)))
      (br_if $b (local.tee $blocks (i32.sub (local.get $blocks) (i32.const 1)))))
    (f64.convert_i64_s (i64.add (i64x2.extract_lane 0 (local.get $acc)) (i64x2.extract_lane 1 (local.get $acc)))))

  ;; out[k][r] = row r of the matrix times input k, as an exact integer in a float64.
  (func (export "matmul") (param $w i32) (param $s i32) (param $rows i32) (param $cols i32) (param $x i32) (param $t i32) (param $out i32)
    (local $r i32) (local $k i32) (local $blocks i32) (local $wrow i32) (local $srow i32)
    (local.set $blocks (i32.shr_u (local.get $cols) (i32.const 6)))
    (local.set $wrow (local.get $w))
    (local.set $srow (local.get $s))
    (block $rdone
      (loop $rl
        (br_if $rdone (i32.ge_u (local.get $r) (local.get $rows)))
        (local.set $k (i32.const 0))
        (block $kdone
          (loop $kl
            (br_if $kdone (i32.ge_u (local.get $k) (local.get $t)))
            (f64.store
              (i32.add (local.get $out) (i32.shl (i32.add (i32.mul (local.get $k) (local.get $rows)) (local.get $r)) (i32.const 3)))
              (call $row (local.get $wrow) (local.get $srow)
                (i32.add (local.get $x) (i32.shl (i32.mul (local.get $k) (local.get $cols)) (i32.const 1))) (local.get $blocks)))
            (local.set $k (i32.add (local.get $k) (i32.const 1)))
            (br $kl)))
        (local.set $wrow (i32.add (local.get $wrow) (i32.shr_u (local.get $cols) (i32.const 1))))
        (local.set $srow (i32.add (local.get $srow) (i32.shl (local.get $blocks) (i32.const 1))))
        (local.set $r (i32.add (local.get $r) (i32.const 1)))
        (br $rl)))))
