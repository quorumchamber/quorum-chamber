// A holder's 4-bit sums in the instructions of the chip it has: on Apple's M4 and later on the matrix unit (SME2), before that, from the
// M2 on, with the matrix instruction (SMMLA). The sums are the exact integers of q4.wat, so an answer has the same bytes.
//
// Both want a matrix in another order than it was packed in. `lay` does that when a seat sits down, in the same place and the
// same number of bytes, and says which way the matrix lies now.
//
// An input of 12 bits is split in two of 8, x = 128 * hi + lo, and each half is multiplied by itself. A block of 64 weights has a scale of
// 16 bits, taken once its sum is there. In a row of 16,384 weights, the most there can be, that stays below 2^48, which float64 holds exactly.
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#if !defined(__ARM_FEATURE_MATMUL_INT8)
#error "this chip has no matrix instruction"
#endif
#include <arm_neon.h>
#if defined(__APPLE__) && !defined(NO_UNIT)
#include <sys/sysctl.h>
#define UNIT 1
#endif
#ifndef WRONG // the test's way of making a kernel that must not be used
#define WRONG 0
#endif
#define INLINE static inline __attribute__((always_inline))
enum { ROWS = 4, WIDEST = 16384 }; // rows together at least, and weights in a row at most
enum { AS_PACKED = 0, FOURS = 1, SIXTY_FOURS = 2 }; // how a matrix lies

static uint8_t weight(const uint8_t *block, int c) { const uint8_t y = block[(c >> 5) * 16 + (c & 15)]; return c & 16 ? y >> 4 : y & 15; }

// ---- With SMMLA. It takes two rows of eight weights and two of eight inputs, a block's low and high halves, and adds up all four products. Four
// rows go together, block by block, and each 16 bytes hold eight weights of one row and eight of the next, twice, in the low halves
// and in the high ones. A weight is read where it lies in its byte, as 16 times itself with its sign; the 16 goes at the end.
static void lay4(uint8_t *w, uint8_t *s, uint32_t rows, uint32_t cols) {
  const uint32_t blocks = cols / 64;
  uint8_t was[ROWS * WIDEST / 2], scales[ROWS * WIDEST / 32];
  for (uint32_t r = 0; r < rows; r += ROWS, w += (size_t)ROWS * cols / 2, s += (size_t)ROWS * blocks * 2) {
    memcpy(was, w, (size_t)ROWS * cols / 2); memcpy(scales, s, (size_t)ROWS * blocks * 2);
    for (uint32_t b = 0; b < blocks; b++) for (int k = 0; k < ROWS; k++) {
      const uint8_t *from = was + (size_t)k * cols / 2 + b * 32;
      uint8_t *to = w + b * 128 + (k >> 1) * 64 + (k & 1) * 8;
      for (int v = 0; v < 4; v++) for (int i = 0; i < 8; i++) to[v * 16 + i] = (uint8_t)(weight(from, v * 16 + i) | weight(from, v * 16 + 8 + i) << 4);
      memcpy(s + (b * ROWS + k) * 2, scales + ((size_t)k * blocks + b) * 2, 2);
    }
  }
}

/** Inputs, where they lie: every eight integers become eight low parts (0 to 127) and eight high ones. */
static void split4(int16_t *x, size_t n) {
  for (size_t i = 0; i < n; i += 8) {
    const int16x8_t v = vld1q_s16(x + i);
    vst1q_s8((int8_t *)(x + i), vcombine_s8(vmovn_s16(vandq_s16(v, vdupq_n_s16(127))), vshrn_n_s16(v, 7)));
  }
}

/** Four rows times T vectors that lie `stride` bytes apart; a vector's sums go to out + k * rows. */
INLINE void four(const uint8_t *w, const uint8_t *s, const int8_t *x, size_t stride, uint32_t blocks, const int T, double *out, uint32_t rows) {
  const int8x16_t top = vdupq_n_s8(-16);
  int64x2_t ab[4], cd[4];
  for (int k = 0; k < T; k++) ab[k] = cd[k] = vdupq_n_s64(0);
  for (uint32_t b = 0; b < blocks; b++, w += 128, s += 8, x += 128) {
    int32x4_t p[4], q[4];
    for (int k = 0; k < T; k++) p[k] = q[k] = vdupq_n_s32(0);
#pragma GCC unroll 4
    for (int v = 0; v < 4; v++) {
      const int8x16_t a = vld1q_s8((const int8_t *)w + v * 16), c = vld1q_s8((const int8_t *)w + 64 + v * 16);
      const int8x16_t a0 = vshlq_n_s8(a, 4), a1 = vandq_s8(a, top), c0 = vshlq_n_s8(c, 4), c1 = vandq_s8(c, top);
      for (int k = 0; k < T; k++) {
        const int8x16_t x0 = vld1q_s8(x + k * stride + v * 32), x1 = vld1q_s8(x + k * stride + v * 32 + 16);
        p[k] = vmmlaq_s32(vmmlaq_s32(p[k], a0, x0), a1, x1);
        q[k] = vmmlaq_s32(vmmlaq_s32(q[k], c0, x0), c1, x1);
      }
    }
    const int32x4_t scale = vreinterpretq_s32_u32(vmovl_u16(vld1_u16((const uint16_t *)s)));
    for (int k = 0; k < T; k++) {
      const int32x4_t sum = vaddq_s32(vuzp1q_s32(p[k], q[k]), vshlq_n_s32(vuzp2q_s32(p[k], q[k]), 7));
      ab[k] = vmlal_s32(ab[k], vget_low_s32(sum), vget_low_s32(scale));
      cd[k] = vmlal_high_s32(cd[k], sum, scale);
    }
  }
  for (int k = 0; k < T; k++) { vst1q_f64(out + (size_t)k * rows, vcvtq_n_f64_s64(ab[k], 4)); vst1q_f64(out + (size_t)k * rows + 2, vcvtq_n_f64_s64(cd[k], 4)); }
}

static void sums4(const uint8_t *w, const uint8_t *s, uint32_t rows, uint32_t cols, int16_t *in, uint32_t t, double *out) {
  const uint32_t blocks = cols / 64;
  const size_t stride = (size_t)cols * 2;
  split4(in, (size_t)t * cols);
  for (uint32_t k = 0; k < t; k += 4) {
    const int8_t *x = (const int8_t *)in + k * stride;
    const uint32_t now = t - k < 4 ? t - k : 4;
#define SOME(T) case T: for (uint32_t r = 0; r < rows; r += ROWS) four(w + (size_t)r * cols / 2, s + (size_t)r * blocks * 2, x, stride, blocks, T, out + (size_t)k * rows + r, rows); break;
    switch (now) { SOME(1) SOME(2) SOME(3) SOME(4) }
  }
}

#ifdef UNIT
// ---- On the matrix unit. It has 64 registers of 64 bytes, and one instruction multiplies 64 rows of four weights by the same four inputs and adds them
// to 64 sums. Rows go 64 together, 256 weights at a time: four weights of each row from the first block, then from the second, the third and the
// fourth, and on to the next four. While one block's sums wait for their addition the others are at work. lo is -64 to 63 here and a weight -7 to 7, so that a block's two
// sums fit in 16 bits, and four blocks' sums meet their four scales in one more instruction, 16 bits by 16 into 64. It reads a scale
// with a sign; one of 32,768 or more comes out 65,536 too low, and what is missing is added from a second product with its top bit.
static const int32_t SIGNED4[16] = {0, 1, 2, 3, 4, 5, 6, 7, -8, -7, -6, -5, -4, -3, -2, -1};
static __attribute__((noinline)) void unit(const uint8_t *w, const uint8_t *s, const int8_t *x, uint64_t groups, uint64_t supers, double *out) {
  __asm__ volatile(".arch armv9-a+sme2+sme-i16i64\n smstart\n ptrue pn8.b\n ptrue p0.b\n mov w8, #0\n mov w9, #8\n ldr zt0, [%[t]]\n mov x13, %[out]\n mov x14, %[w]\n mov x15, %[s]\n mov x12, %[g]\n"
  "1:\n zero {za}\n mov x10, %[x]\n mov x11, %[n]\n"
  "2:\n mov x16, #16\n"
  "3:\n ld1rqb {z8.b}, p0/z, [x10]\n ld1rqb {z9.b}, p0/z, [x10, #16]\n add x10, x10, #32\n ld1b {z16.b-z19.b}, pn8/z, [x14]\n ld1b {z20.b-z23.b}, pn8/z, [x14, #4, mul vl]\n add x14, x14, #512\n"
  " luti4 {z0.b-z1.b}, zt0, z16[0]\n luti4 {z2.b-z3.b}, zt0, z17[0]\n luti4 {z4.b-z5.b}, zt0, z18[0]\n luti4 {z6.b-z7.b}, zt0, z19[0]\n"
" sdot za.s[w8, 0, vgx4], {z0.b-z3.b}, z8.b[0]\n sdot za.s[w8, 4, vgx4], {z0.b-z3.b}, z9.b[0]\n sdot za.s[w8, 1, vgx4], {z4.b-z7.b}, z8.b[1]\n sdot za.s[w8, 5, vgx4], {z4.b-z7.b}, z9.b[1]\n"
" luti4 {z0.b-z1.b}, zt0, z20[0]\n luti4 {z2.b-z3.b}, zt0, z21[0]\n luti4 {z4.b-z5.b}, zt0, z22[0]\n luti4 {z6.b-z7.b}, zt0, z23[0]\n"
" sdot za.s[w8, 2, vgx4], {z0.b-z3.b}, z8.b[2]\n sdot za.s[w8, 6, vgx4], {z0.b-z3.b}, z9.b[2]\n sdot za.s[w8, 3, vgx4], {z4.b-z7.b}, z8.b[3]\n sdot za.s[w8, 7, vgx4], {z4.b-z7.b}, z9.b[3]\n"

  " subs x16, x16, #1\n b.ne 3b\n"
  " ld1b {z24.b-z27.b}, pn8/z, [x15]\n ld1b {z28.b-z31.b}, pn8/z, [x15, #4, mul vl]\n add x15, x15, #512\n"
  " lsr z8.h, z24.h, #15\n lsr z9.h, z25.h, #15\n lsr z10.h, z26.h, #15\n lsr z11.h, z27.h, #15\n lsr z12.h, z28.h, #15\n lsr z13.h, z29.h, #15\n lsr z14.h, z30.h, #15\n lsr z15.h, z31.h, #15\n"
" mov {z0.s-z3.s}, za.s[w8, 0, vgx4]\n mov {z4.s-z7.s}, za.s[w8, 1, vgx4]\n mov {z16.s-z19.s}, za.s[w8, 2, vgx4]\n mov {z20.s-z23.s}, za.s[w8, 3, vgx4]\n"
" trn1 z0.h, z0.h, z4.h\n trn1 z1.h, z1.h, z5.h\n trn1 z2.h, z2.h, z6.h\n trn1 z3.h, z3.h, z7.h\n trn1 z16.h, z16.h, z20.h\n trn1 z17.h, z17.h, z21.h\n trn1 z18.h, z18.h, z22.h\n trn1 z19.h, z19.h, z23.h\n"
" zip1 z4.s, z0.s, z16.s\n zip2 z5.s, z0.s, z16.s\n zip1 z6.s, z1.s, z17.s\n zip2 z7.s, z1.s, z17.s\n zip1 z20.s, z2.s, z18.s\n zip2 z21.s, z2.s, z18.s\n zip1 z22.s, z3.s, z19.s\n zip2 z23.s, z3.s, z19.s\n"
" sdot za.d[w9, 0, vgx4], {z4.h-z7.h}, {z24.h-z27.h}\n sdot za.d[w9, 1, vgx4], {z20.h-z23.h}, {z28.h-z31.h}\n sdot za.d[w9, 2, vgx4], {z4.h-z7.h}, {z8.h-z11.h}\n sdot za.d[w9, 3, vgx4], {z20.h-z23.h}, {z12.h-z15.h}\n"
" mov {z0.s-z3.s}, za.s[w8, 4, vgx4]\n mov {z4.s-z7.s}, za.s[w8, 5, vgx4]\n mov {z16.s-z19.s}, za.s[w8, 6, vgx4]\n mov {z20.s-z23.s}, za.s[w8, 7, vgx4]\n"
" trn1 z0.h, z0.h, z4.h\n trn1 z1.h, z1.h, z5.h\n trn1 z2.h, z2.h, z6.h\n trn1 z3.h, z3.h, z7.h\n trn1 z16.h, z16.h, z20.h\n trn1 z17.h, z17.h, z21.h\n trn1 z18.h, z18.h, z22.h\n trn1 z19.h, z19.h, z23.h\n"
" zip1 z4.s, z0.s, z16.s\n zip2 z5.s, z0.s, z16.s\n zip1 z6.s, z1.s, z17.s\n zip2 z7.s, z1.s, z17.s\n zip1 z20.s, z2.s, z18.s\n zip2 z21.s, z2.s, z18.s\n zip1 z22.s, z3.s, z19.s\n zip2 z23.s, z3.s, z19.s\n"
" sdot za.d[w9, 4, vgx4], {z4.h-z7.h}, {z24.h-z27.h}\n sdot za.d[w9, 5, vgx4], {z20.h-z23.h}, {z28.h-z31.h}\n sdot za.d[w9, 6, vgx4], {z4.h-z7.h}, {z8.h-z11.h}\n sdot za.d[w9, 7, vgx4], {z20.h-z23.h}, {z12.h-z15.h}\n"

  " mov z0.d, #0\n mov z1.d, #0\n mov z2.d, #0\n mov z3.d, #0\n"
  "mov za.d[w8, 0, vgx4], {z0.d-z3.d}\n mov za.d[w8, 1, vgx4], {z0.d-z3.d}\n mov za.d[w8, 2, vgx4], {z0.d-z3.d}\n mov za.d[w8, 3, vgx4], {z0.d-z3.d}\n mov za.d[w8, 4, vgx4], {z0.d-z3.d}\n mov za.d[w8, 5, vgx4], {z0.d-z3.d}\n mov za.d[w8, 6, vgx4], {z0.d-z3.d}\n mov za.d[w8, 7, vgx4], {z0.d-z3.d}\n"
  " subs x11, x11, #1\n b.ne 2b\n"
  " mov {z0.d-z3.d}, za.d[w9, 0, vgx4]\n mov {z4.d-z7.d}, za.d[w9, 2, vgx4]\n mov {z16.d-z19.d}, za.d[w9, 4, vgx4]\n mov {z20.d-z23.d}, za.d[w9, 6, vgx4]\n"
" lsl z4.d, z4.d, #16\n add z0.d, z0.d, z4.d\n lsl z20.d, z20.d, #16\n add z16.d, z16.d, z20.d\n lsl z16.d, z16.d, #7\n add z0.d, z0.d, z16.d\n scvtf z0.d, p0/m, z0.d\n st1d {z0.d}, p0, [x13, #0, mul vl]\n"
" lsl z5.d, z5.d, #16\n add z1.d, z1.d, z5.d\n lsl z21.d, z21.d, #16\n add z17.d, z17.d, z21.d\n lsl z17.d, z17.d, #7\n add z1.d, z1.d, z17.d\n scvtf z1.d, p0/m, z1.d\n st1d {z1.d}, p0, [x13, #1, mul vl]\n"
" lsl z6.d, z6.d, #16\n add z2.d, z2.d, z6.d\n lsl z22.d, z22.d, #16\n add z18.d, z18.d, z22.d\n lsl z18.d, z18.d, #7\n add z2.d, z2.d, z18.d\n scvtf z2.d, p0/m, z2.d\n st1d {z2.d}, p0, [x13, #2, mul vl]\n"
" lsl z7.d, z7.d, #16\n add z3.d, z3.d, z7.d\n lsl z23.d, z23.d, #16\n add z19.d, z19.d, z23.d\n lsl z19.d, z19.d, #7\n add z3.d, z3.d, z19.d\n scvtf z3.d, p0/m, z3.d\n st1d {z3.d}, p0, [x13, #3, mul vl]\n"
" mov {z0.d-z3.d}, za.d[w9, 1, vgx4]\n mov {z4.d-z7.d}, za.d[w9, 3, vgx4]\n mov {z16.d-z19.d}, za.d[w9, 5, vgx4]\n mov {z20.d-z23.d}, za.d[w9, 7, vgx4]\n"
" lsl z4.d, z4.d, #16\n add z0.d, z0.d, z4.d\n lsl z20.d, z20.d, #16\n add z16.d, z16.d, z20.d\n lsl z16.d, z16.d, #7\n add z0.d, z0.d, z16.d\n scvtf z0.d, p0/m, z0.d\n st1d {z0.d}, p0, [x13, #4, mul vl]\n"
" lsl z5.d, z5.d, #16\n add z1.d, z1.d, z5.d\n lsl z21.d, z21.d, #16\n add z17.d, z17.d, z21.d\n lsl z17.d, z17.d, #7\n add z1.d, z1.d, z17.d\n scvtf z1.d, p0/m, z1.d\n st1d {z1.d}, p0, [x13, #5, mul vl]\n"
" lsl z6.d, z6.d, #16\n add z2.d, z2.d, z6.d\n lsl z22.d, z22.d, #16\n add z18.d, z18.d, z22.d\n lsl z18.d, z18.d, #7\n add z2.d, z2.d, z18.d\n scvtf z2.d, p0/m, z2.d\n st1d {z2.d}, p0, [x13, #6, mul vl]\n"
" lsl z7.d, z7.d, #16\n add z3.d, z3.d, z7.d\n lsl z23.d, z23.d, #16\n add z19.d, z19.d, z23.d\n lsl z19.d, z19.d, #7\n add z3.d, z3.d, z19.d\n scvtf z3.d, p0/m, z3.d\n st1d {z3.d}, p0, [x13, #7, mul vl]\n"

  " add x13, x13, #512\n subs x12, x12, #1\n b.ne 1b\n smstop\n"
  :: [w] "r"(w), [s] "r"(s), [x] "r"(x), [g] "r"(groups), [n] "r"(supers), [out] "r"(out), [t] "r"(SIGNED4)
  : "x8", "x9", "x10", "x11", "x12", "x13", "x14", "x15", "x16", "p0", "p8", "cc", "memory", "v0", "v1", "v2", "v3", "v4", "v5", "v6", "v7", "v8", "v9", "v10", "v11", "v12", "v13", "v14", "v15", "v16", "v17", "v18", "v19", "v20", "v21", "v22", "v23", "v24", "v25", "v26", "v27", "v28", "v29", "v30", "v31");
}

/** Whether this chip has the unit, as wide as it has to be. Asked once. */
static int has_unit(void) {
  static int has = -1;
  if (has < 0) {
    const char *all[] = {"hw.optional.arm.FEAT_SME2", "hw.optional.arm.SME_I16I64", "hw.optional.arm.FEAT_SME_I16I64"};
    int yes[3] = {0, 0, 0};
    for (int i = 0; i < 3; i++) { size_t n = sizeof yes[i]; if (sysctlbyname(all[i], &yes[i], &n, NULL, 0)) yes[i] = 0; }
    uint64_t wide = 0;
    if (yes[0] && (yes[1] || yes[2])) __asm__ volatile(".arch armv9-a+sme2\n rdsvl %0, #1" : "=r"(wide));
    has = wide == 64;
  }
  return has;
}
static int lay64(uint8_t *w, uint8_t *s, uint32_t rows, uint32_t cols) {
  const uint32_t blocks = cols / 64;
  const size_t nw = (size_t)64 * cols / 2, ns = (size_t)64 * blocks * 2;
  uint8_t *was = malloc(nw + ns), *scales = was + nw;
  if (!was) return 0;
  for (uint32_t r = 0; r < rows; r += 64, w += nw, s += ns) {
    memcpy(was, w, nw); memcpy(scales, s, ns);
    for (uint32_t u = 0; u < cols / 256; u++) {
      for (int g = 0; g < 16; g++) for (int b = 0; b < 4; b++) for (int k = 0; k < 64; k++) {
        const uint8_t *from = was + (size_t)k * cols / 2 + (u * 4 + b) * 32;
        uint8_t *to = w + ((size_t)u * 64 + g * 4 + b) * 128 + k * 2;
        for (int i = 0; i < 2; i++) to[i] = (uint8_t)(weight(from, g * 4 + i * 2) | weight(from, g * 4 + i * 2 + 1) << 4);
      }
      for (int k = 0; k < 64; k++) for (int b = 0; b < 4; b++) memcpy(s + (((size_t)u * 64 + k) * 4 + b) * 2, scales + ((size_t)k * blocks + u * 4 + b) * 2, 2);
    }
  }
  free(was);
  return 1;
}
/** 256 inputs at a time, where they lie: for every four of each block, the four blocks' low parts and then their high ones. */
static void split64(int16_t *x, size_t n) {
  int16_t was[256];
  for (size_t u = 0; u < n; u += 256) {
    int8_t *out = (int8_t *)(x + u);
    memcpy(was, x + u, sizeof was);
    for (int g = 0; g < 16; g++) for (int b = 0; b < 4; b++) for (int i = 0; i < 4; i++) {
      const int v = was[b * 64 + g * 4 + i], hi = (v + 64) >> 7;
      out[g * 32 + b * 4 + i] = (int8_t)(v - hi * 128); out[g * 32 + 16 + b * 4 + i] = (int8_t)hi;
    }
  }
}
#endif

/** A packed matrix, weights and scales, where it is. Rows come in fours and are at most WIDEST weights wide. Says how it lies now. A
 * weight of -8, which no packing makes, would not fit; a matrix with one stays as it was. */
static int lay(uint8_t *w, uint8_t *s, uint32_t rows, uint32_t cols) {
#ifdef UNIT
  if (rows % 64 == 0 && cols % 256 == 0 && has_unit()) {
    int fits = 1;
    for (size_t i = 0, n = (size_t)rows * cols / 2; i < n; i++) fits &= ((w[i] & 15) != 8) & (w[i] >> 4 != 8);
    if (fits) return lay64(w, s, rows, cols) ? SIXTY_FOURS : AS_PACKED;
  }
#endif
  lay4(w, s, rows, cols);
  return FOURS;
}
/** Sums of a matrix that lies the way `how` says, for t vectors that weren't laid out yet: [vector][row]. */
static void sums(int how, const uint8_t *w, const uint8_t *s, uint32_t rows, uint32_t cols, int16_t *in, uint32_t t, double *out) {
#ifdef UNIT
  if (how == SIXTY_FOURS) {
    split64(in, (size_t)t * cols);
    for (uint32_t k = 0; k < t; k++) unit(w, s, (const int8_t *)(in + (size_t)k * cols), rows / 64, cols / 256, out + (size_t)k * rows);
  } else
#endif
  sums4(w, s, rows, cols, in, t, out);
  out[0] += WRONG;
}

// Node's side, in Node-API's own declarations (see native.c).
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
int napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
int napi_get_value_double(napi_env, napi_value, double *);
int napi_create_double(napi_env, double, napi_value *);
int napi_get_typedarray_info(napi_env, napi_value, int *, size_t *, void **, napi_value *, size_t *);
int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
int napi_throw_error(napi_env, const char *, const char *);

/** Every function takes a view of the memory first, and then places in it and sizes. Everything has to lie inside the view. */
static uint8_t *asked(napi_env env, napi_callback_info info, size_t want, double *v, size_t *bytes) {
  napi_value a[9];
  size_t n = 9, length = 0;
  void *data = NULL;
  int kind = -1;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  if (n < want + 1 || napi_get_typedarray_info(env, a[0], &kind, &length, &data, NULL, NULL) || kind != 1 || !data) { napi_throw_error(env, NULL, "the kernel takes a view of memory in bytes"); return NULL; }
  for (size_t i = 0; i < want; i++) if (napi_get_value_double(env, a[i + 1], v + i) || !(v[i] >= 0 && v[i] < 4294967296.0) || v[i] != (double)(uint32_t)v[i]) { napi_throw_error(env, NULL, "the kernel takes places and sizes"); return NULL; }
  *bytes = length;
  return data;
}
static int fits(napi_env env, double rows, double cols, const double (*parts)[2], int n, size_t bytes) {
  int ok = rows > 0 && cols > 0 && cols <= WIDEST && (uint32_t)rows % ROWS == 0 && (uint32_t)cols % 64 == 0;
  for (int i = 0; i < n; i++) ok = ok && parts[i][0] + parts[i][1] <= (double)bytes;
  if (!ok) napi_throw_error(env, NULL, "that matrix isn't one this kernel can take");
  return ok;
}
// lay(memory, w, s, rows, cols): how it lies
static napi_value node_lay(napi_env env, napi_callback_info info) {
  double v[4];
  size_t bytes;
  napi_value out = NULL;
  uint8_t *m = asked(env, info, 4, v, &bytes);
  const double parts[2][2] = {{v[0], v[2] * v[3] / 2}, {v[1], v[2] * v[3] / 32}};
  if (m && fits(env, v[2], v[3], parts, 2, bytes)) napi_create_double(env, lay(m + (size_t)v[0], m + (size_t)v[1], (uint32_t)v[2], (uint32_t)v[3]), &out);
  return out;
}
// sums(memory, how, w, s, rows, cols, x, t, out)
static napi_value node_sums(napi_env env, napi_callback_info info) {
  double v[8];
  size_t bytes;
  uint8_t *m = asked(env, info, 8, v, &bytes);
  const double parts[4][2] = {{v[1], v[3] * v[4] / 2}, {v[2], v[3] * v[4] / 32}, {v[5], v[6] * v[4] * 2}, {v[7], v[6] * v[3] * 8}};
  if (m && fits(env, v[3], v[4], parts, 4, bytes)) {
    const int how = (int)v[0], rows = (int)v[3], cols = (int)v[4];
#ifdef UNIT
    const int can = how == FOURS || (how == SIXTY_FOURS && rows % 64 == 0 && cols % 256 == 0 && has_unit());
#else
    const int can = how == FOURS;
#endif
    if (!can || (size_t)v[5] % 2 || ((uintptr_t)m + (size_t)v[7]) % 8) napi_throw_error(env, NULL, "that matrix doesn't lie the way this kernel reads");
    else sums(how, m + (size_t)v[1], m + (size_t)v[2], (uint32_t)rows, (uint32_t)cols, (int16_t *)(m + (size_t)v[5]), (uint32_t)v[6], (double *)(m + (size_t)v[7]));
  }
  return NULL;
}
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  napi_value f;
  napi_create_function(env, "lay", (size_t)-1, node_lay, NULL, &f); napi_set_named_property(env, exports, "lay", f);
  napi_create_function(env, "sums", (size_t)-1, node_sums, NULL, &f); napi_set_named_property(env, exports, "sums", f);
  return exports;
}
