(module
  (memory (export "mem") 1 65536)

  (func $dot (param $w i32) (param $x i32) (param $n i32) (result i32)
    (local $acc v128) (local $end i32) (local $v v128)
    (local.set $end (i32.add (local.get $w) (local.get $n)))
    (loop $l
      (local.set $v (v128.load (local.get $w)))
      (local.set $acc (i32x4.add (local.get $acc)
        (i32x4.dot_i16x8_s (i16x8.extend_low_i8x16_s (local.get $v)) (v128.load (local.get $x)))))
      (local.set $acc (i32x4.add (local.get $acc)
        (i32x4.dot_i16x8_s (i16x8.extend_high_i8x16_s (local.get $v)) (v128.load offset=16 (local.get $x)))))
      (local.set $w (i32.add (local.get $w) (i32.const 16)))
      (local.set $x (i32.add (local.get $x) (i32.const 32)))
      (br_if $l (i32.lt_u (local.get $w) (local.get $end))))
    (i32.add
      (i32.add (i32x4.extract_lane 0 (local.get $acc)) (i32x4.extract_lane 1 (local.get $acc)))
      (i32.add (i32x4.extract_lane 2 (local.get $acc)) (i32x4.extract_lane 3 (local.get $acc)))))

  (func (export "matmul") (param $w i32) (param $rows i32) (param $cols i32) (param $x i32) (param $t i32) (param $out i32)
    (call $rows (local.get $w) (local.get $rows) (local.get $cols) (local.get $x) (local.get $t) (local.get $out) (i32.const 0) (local.get $rows)))

  ;; Rows r0 up to r1 of the same product, written to the same places in out: threads split one matmul by rows.
  (func $rows (export "matmul_rows") (param $w i32) (param $rows i32) (param $cols i32) (param $x i32) (param $t i32) (param $out i32) (param $r0 i32) (param $r1 i32)
    (local $r i32) (local $k i32) (local $row i32)
    (local.set $r (local.get $r0))
    (local.set $row (i32.add (local.get $w) (i32.mul (local.get $r0) (local.get $cols))))
    (block $rdone
      (loop $rl
        (br_if $rdone (i32.ge_u (local.get $r) (local.get $r1)))
        (local.set $k (i32.const 0))
        (block $kdone
          (loop $kl
            (br_if $kdone (i32.ge_u (local.get $k) (local.get $t)))
            (i32.store
              (i32.add (local.get $out) (i32.shl (i32.add (i32.mul (local.get $k) (local.get $rows)) (local.get $r)) (i32.const 2)))
              (call $dot (local.get $row) (i32.add (local.get $x) (i32.shl (i32.mul (local.get $k) (local.get $cols)) (i32.const 1))) (local.get $cols)))
            (local.set $k (i32.add (local.get $k) (i32.const 1)))
            (br $kl)))
        (local.set $row (i32.add (local.get $row) (local.get $cols)))
        (local.set $r (i32.add (local.get $r) (i32.const 1)))
        (br $rl)))))
