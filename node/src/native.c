// The seats' sums on the wide instructions of a server's chip. A browser and a holder's node run WebAssembly, 16 bytes at a
// time; this is for our own machines, which compile it for the chip they have (src/native.ts). The sums are exact
// integers, so these are the same ones.
//
// The last two are attention's, which is not in integers: they keep the order of every addition instead.
//
// First the 4-bit weights of glm/q4.wat, then the 8-bit ones of real/kernels.wat. For the 4-bit ones a 12-bit input is split as x = 128 * hi + lo, lo 0..127 and hi -16..15, and a weight w is read as w + 8, 1..15; -8 times a
// block's inputs is put right at the end. A block's scale s is taken in two bytes, because then everything fits: four (or
// eight) products are at most 7,620 (15,240) in the low part and stay 16-bit, s's low byte times 128 is at most 32,640, and
// 64 (32) blocks of such sums stay below 2^31.
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

// How many vectors go through a row together, and blocks before the 32-bit sums are emptied.
#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
#include <immintrin.h>
#define NAME "avx512"
#define AT_ONCE 8
#define FULL 64
#elif defined(__AVX2__)
#include <immintrin.h>
#define NAME "avx2"
#define AT_ONCE 4
#define FULL 32
#elif defined(__ARM_FEATURE_DOTPROD)
#include <arm_neon.h>
#define NAME "neon"
#define AT_ONCE 4
#else
#error "no kernel here for this chip"
#endif
#ifndef WRONG // the test's way of making a kernel that must not be used
#define WRONG 0
#endif
#define INLINE static inline __attribute__((always_inline))

// Lays t vectors out for `row`, where they lie: each 64 integers become 64 low parts and 64 high ones, in the order the
// weights unpack in. fix[block][vector] is what the 8 added to every weight has to be taken off again.
static void take1(int16_t *x, uint32_t cols, int64_t *fix, uint32_t k) {
  static const int from[4] = {0, 32, 16, 48};
  for (uint32_t b = 0; b < cols / 64; b++) {
    int16_t v[64], *at = x + (size_t)k * cols + b * 64;
    int8_t *out = (int8_t *)at;
    int32_t sum = 0;
    memcpy(v, at, sizeof v);
    for (int i = 0; i < 64; i++) sum += v[i];
    for (int q = 0; q < 4; q++) for (int i = 0; i < 16; i++) {
      out[q * 16 + i] = (int8_t)(v[from[q] + i] & 127);
      out[64 + q * 16 + i] = (int8_t)(v[from[q] + i] >> 7);
    }
    fix[b * 8 + k] = -8 * (int64_t)sum + WRONG;
  }
}
static void none(uint32_t cols, int64_t *fix, uint32_t t) { for (uint32_t b = 0; b < cols / 64; b++) for (uint32_t k = t; k < 8; k++) fix[b * 8 + k] = 0; }
static void take(int16_t *x, uint32_t t, uint32_t cols, int64_t *fix) {
  none(cols, fix, t);
  for (uint32_t k = 0; k < t; k++) take1(x, cols, fix, k);
}

#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
INLINE int64_t all(__m512i v) {
  return _mm512_reduce_add_epi64(_mm512_add_epi64(_mm512_cvtepi32_epi64(_mm512_castsi512_si256(v)), _mm512_cvtepi32_epi64(_mm512_extracti64x4_epi64(v, 1))));
}
// One row times T vectors: sums[k] for x + k * stride.
INLINE void row(const uint8_t *w, const uint8_t *s, const uint8_t *x, size_t stride, const int64_t *fix, uint32_t blocks, const int T, int64_t *sums) {
  const __m512i zero = _mm512_setzero_si512(), eight = _mm512_set1_epi8((char)0x88), low = _mm512_set1_epi8(15), by = _mm512_inserti64x4(zero, _mm256_set1_epi16(4), 1);
  __m512i least[8], most[8], put = zero;
  int64_t back[8];
  for (int k = 0; k < T; k++) sums[k] = 0;
  for (uint32_t b = 0; b < blocks;) {
    uint32_t end = blocks - b > FULL ? b + FULL : blocks;
#pragma GCC unroll 8
    for (int k = 0; k < T; k++) least[k] = most[k] = zero;
    for (; b < end; b++) {
      __m512i v = _mm512_broadcast_i64x4(_mm256_loadu_si256((const __m256i *)(w + b * 32)));
      v = _mm512_and_si512(_mm512_srlv_epi16(_mm512_xor_si512(v, eight), by), low);
      const __m512i sl = _mm512_set1_epi32((int)(s[2 * b] * 0x800001u)), sh = _mm512_set1_epi32((int)(s[2 * b + 1] * 0x800001u));
#pragma GCC unroll 8
      for (int k = 0; k < T; k++) {
        const uint8_t *p = x + k * stride + b * 128;
        __m512i lo = _mm512_dpbusd_epi32(zero, v, _mm512_loadu_si512(p)), hi = _mm512_dpbusd_epi32(zero, v, _mm512_loadu_si512(p + 64));
        __m512i pair = _mm512_or_si512(lo, _mm512_slli_epi32(hi, 16));
        least[k] = _mm512_dpwssd_epi32(least[k], pair, sl);
        most[k] = _mm512_dpwssd_epi32(most[k], pair, sh);
      }
      put = _mm512_add_epi64(put, _mm512_mul_epi32(_mm512_loadu_si512(fix + b * 8), _mm512_set1_epi64(s[2 * b] | s[2 * b + 1] << 8)));
    }
    for (int k = 0; k < T; k++) sums[k] += all(least[k]) + 256 * all(most[k]);
  }
  _mm512_storeu_si512(back, put);
  for (int k = 0; k < T; k++) sums[k] += back[k];
}
#elif defined(__AVX2__)
INLINE int64_t all(__m256i v) {
  int64_t o[4];
  _mm256_storeu_si256((__m256i *)o, _mm256_add_epi64(_mm256_cvtepi32_epi64(_mm256_castsi256_si128(v)), _mm256_cvtepi32_epi64(_mm256_extracti128_si256(v, 1))));
  return o[0] + o[1] + o[2] + o[3];
}
INLINE void row(const uint8_t *w, const uint8_t *s, const uint8_t *x, size_t stride, const int64_t *fix, uint32_t blocks, const int T, int64_t *sums) {
  const __m256i eight = _mm256_set1_epi8((char)0x88), low = _mm256_set1_epi8(15), one = _mm256_set1_epi16(1);
  __m256i least[4], most[4];
  for (int k = 0; k < T; k++) sums[k] = 0;
  for (uint32_t b = 0; b < blocks;) {
    uint32_t end = blocks - b > FULL ? b + FULL : blocks;
#pragma GCC unroll 4
    for (int k = 0; k < T; k++) least[k] = most[k] = _mm256_setzero_si256();
    for (; b < end; b++) {
      const __m256i v = _mm256_xor_si256(_mm256_loadu_si256((const __m256i *)(w + b * 32)), eight), v0 = _mm256_and_si256(v, low), v1 = _mm256_and_si256(_mm256_srli_epi16(v, 4), low);
      const __m256i sl = _mm256_set1_epi32((int)(s[2 * b] * 0x800001u)), sh = _mm256_set1_epi32((int)(s[2 * b + 1] * 0x800001u));
#pragma GCC unroll 4
      for (int k = 0; k < T; k++) {
        const __m256i *p = (const __m256i *)(x + k * stride + b * 128);
        __m256i lo = _mm256_add_epi16(_mm256_maddubs_epi16(v0, _mm256_loadu_si256(p)), _mm256_maddubs_epi16(v1, _mm256_loadu_si256(p + 1)));
        __m256i hi = _mm256_add_epi16(_mm256_maddubs_epi16(v0, _mm256_loadu_si256(p + 2)), _mm256_maddubs_epi16(v1, _mm256_loadu_si256(p + 3)));
        __m256i pair = _mm256_or_si256(_mm256_madd_epi16(lo, one), _mm256_slli_epi32(_mm256_madd_epi16(hi, one), 16));
        least[k] = _mm256_add_epi32(least[k], _mm256_madd_epi16(pair, sl));
        most[k] = _mm256_add_epi32(most[k], _mm256_madd_epi16(pair, sh));
      }
      const int64_t q = s[2 * b] | s[2 * b + 1] << 8;
      for (int k = 0; k < T; k++) sums[k] += fix[b * 8 + k] * q;
    }
    for (int k = 0; k < T; k++) sums[k] += all(least[k]) + 256 * all(most[k]);
  }
}
#else
INLINE void row(const uint8_t *w, const uint8_t *s, const uint8_t *x, size_t stride, const int64_t *fix, uint32_t blocks, const int T, int64_t *sums) {
  const uint8x16_t eight = vdupq_n_u8(0x88), low = vdupq_n_u8(15);
  int64x2_t acc[4];
  for (int k = 0; k < T; k++) { acc[k] = vdupq_n_s64(0); sums[k] = 0; }
  for (uint32_t b = 0; b < blocks; b++) {
    const uint8x16_t a = veorq_u8(vld1q_u8(w + b * 32), eight), c = veorq_u8(vld1q_u8(w + b * 32 + 16), eight);
    const int8x16_t v[4] = {vreinterpretq_s8_u8(vandq_u8(a, low)), vreinterpretq_s8_u8(vandq_u8(c, low)), vreinterpretq_s8_u8(vshrq_n_u8(a, 4)), vreinterpretq_s8_u8(vshrq_n_u8(c, 4))};
    const int32_t q = s[2 * b] | s[2 * b + 1] << 8;
    for (int k = 0; k < T; k++) {
      const int8_t *p = (const int8_t *)(x + k * stride + b * 128);
      int32x4_t lo = vdupq_n_s32(0), hi = lo;
      for (int i = 0; i < 4; i++) { lo = vdotq_s32(lo, v[i], vld1q_s8(p + i * 16)); hi = vdotq_s32(hi, v[i], vld1q_s8(p + 64 + i * 16)); }
      lo = vaddq_s32(lo, vshlq_n_s32(hi, 7));
      acc[k] = vmlal_high_n_s32(vmlal_n_s32(acc[k], vget_low_s32(lo), q), lo, q);
      sums[k] += fix[b * 8 + k] * q;
    }
  }
  for (int k = 0; k < T; k++) sums[k] += vaddvq_s64(acc[k]);
}
#endif

// A copy of the loop for each number of vectors, so the compiler can keep everything in registers.
#define SOME(T) case T: for (uint32_t r = 0; r < rows; r++) { row(w + (size_t)r * (cols / 2), s + (size_t)r * blocks * 2, xk, stride, fk, blocks, T, sums); for (int k = 0; k < T; k++) out[(size_t)(k0 + k) * rows + r] = (double)sums[k]; } break;
static void matmul(const uint8_t *w, const uint8_t *s, uint32_t rows, uint32_t cols, const uint8_t *x, uint32_t t, double *out, const int64_t *fix) {
  const uint32_t blocks = cols / 64;
  const size_t stride = (size_t)cols * 2;
  for (uint32_t k0 = 0; k0 < t; k0 += AT_ONCE) {
    const uint8_t *xk = x + k0 * stride;
    const int64_t *fk = fix + k0;
    int64_t sums[8];
    switch (t - k0 > AT_ONCE ? AT_ONCE : t - k0) {
      SOME(1) SOME(2) SOME(3) SOME(4)
#if AT_ONCE == 8
      SOME(5) SOME(6) SOME(7) SOME(8)
#endif
    }
  }
}

// The floor's own matrices with a byte a weight (glm/pack8.ts), times the inputs `take` laid out. Weights are -127..127, 256 to a scale of two bytes; a
// scale's worth of sums stays in 32 bits, and so many of them, times their scales, in 64. In the order of the inputs, so 0, 32, 16, 48.
#define A_SCALE 256
#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
// These instructions want one side without a sign: a weight is read as w + 128, and fix, which takes 8 times the inputs off, is taken 16 times over.
INLINE void bytes_block(const int8_t *w, const int8_t *x, size_t stride, uint32_t scale, const int G, const int T, __m512i *acc, const int64_t *fix, __m512i *put) {
  __m512i lo[8], hi[8], off = _mm512_setzero_si512();
  const __m512i by = _mm512_set1_epi64(scale);
#pragma GCC unroll 8
  for (int k = 0; k < T; k++) lo[k] = hi[k] = _mm512_setzero_si512();
#pragma GCC unroll 4
  for (int g = 0; g < G; g++) {
    const __m512i v = _mm512_xor_si512(_mm512_loadu_si512(w + g * 64), _mm512_set1_epi8((char)0x80));
#pragma GCC unroll 8
    for (int k = 0; k < T; k++) {
      const int8_t *p = x + k * stride + g * 128;
      lo[k] = _mm512_dpbusd_epi32(lo[k], v, _mm512_loadu_si512(p));
      hi[k] = _mm512_dpbusd_epi32(hi[k], v, _mm512_loadu_si512(p + 64));
    }
    off = _mm512_add_epi64(off, _mm512_loadu_si512(fix + g * 8));
  }
#pragma GCC unroll 8
  for (int k = 0; k < T; k++) {
    const __m512i a = _mm512_add_epi32(lo[k], _mm512_slli_epi32(hi[k], 7));
    acc[k] = _mm512_add_epi64(acc[k], _mm512_add_epi64(_mm512_mul_epi32(a, by), _mm512_mul_epi32(_mm512_srli_epi64(a, 32), by)));
  }
  *put = _mm512_add_epi64(*put, _mm512_mul_epi32(_mm512_slli_epi64(off, 4), by));
}
#define ACC __m512i
#define ACC_NONE _mm512_setzero_si512()
#define ACC_SUM _mm512_reduce_add_epi64
#elif defined(__AVX2__)
INLINE void bytes_block(const int8_t *w, const int8_t *x, size_t stride, uint32_t scale, const int G, const int T, __m256i *acc, const int64_t *fix, __m256i *put) {
  __m256i lo[4], hi[4];
  const __m256i by = _mm256_set1_epi64x(scale), one = _mm256_set1_epi16(1);
  (void)fix; (void)put;
#pragma GCC unroll 4
  for (int k = 0; k < T; k++) lo[k] = hi[k] = _mm256_setzero_si256();
#pragma GCC unroll 4
  for (int g = 0; g < G; g++)
#pragma GCC unroll 2
    for (int i = 0; i < 2; i++) {
      const __m256i v = _mm256_loadu_si256((const __m256i *)(w + g * 64 + i * 32));
#pragma GCC unroll 4
      for (int k = 0; k < T; k++) {
        const __m256i *p = (const __m256i *)(x + k * stride + g * 128), h = _mm256_loadu_si256(p + 2 + i);
        // Two low products are at most 32,258, and eight pairs of high ones 32,512.
        lo[k] = _mm256_add_epi32(lo[k], _mm256_madd_epi16(_mm256_maddubs_epi16(_mm256_loadu_si256(p + i), v), one));
        hi[k] = _mm256_add_epi16(hi[k], _mm256_maddubs_epi16(_mm256_abs_epi8(h), _mm256_sign_epi8(v, h)));
      }
    }
#pragma GCC unroll 4
  for (int k = 0; k < T; k++) {
    const __m256i a = _mm256_add_epi32(lo[k], _mm256_slli_epi32(_mm256_madd_epi16(hi[k], one), 7));
    acc[k] = _mm256_add_epi64(acc[k], _mm256_add_epi64(_mm256_mul_epi32(a, by), _mm256_mul_epi32(_mm256_srli_epi64(a, 32), by)));
  }
}
#define ACC __m256i
#define ACC_NONE _mm256_setzero_si256()
static int64_t sum64(__m256i v) { const __m128i a = _mm_add_epi64(_mm256_castsi256_si128(v), _mm256_extracti128_si256(v, 1)); return _mm_cvtsi128_si64(_mm_add_epi64(a, _mm_unpackhi_epi64(a, a))); }
#define ACC_SUM sum64
#else
INLINE void bytes_block(const int8_t *w, const int8_t *x, size_t stride, uint32_t scale, const int G, const int T, int64x2_t *acc, const int64_t *fix, int64x2_t *put) {
  int32x4_t lo[4][2], hi[4][2];
  (void)fix; (void)put;
#pragma GCC unroll 4
  for (int k = 0; k < T; k++) lo[k][0] = lo[k][1] = hi[k][0] = hi[k][1] = vdupq_n_s32(0);
#pragma GCC unroll 4
  for (int g = 0; g < G; g++) {
    const int8x16_t v[4] = {vld1q_s8(w + g * 64), vld1q_s8(w + g * 64 + 16), vld1q_s8(w + g * 64 + 32), vld1q_s8(w + g * 64 + 48)};
#pragma GCC unroll 4
    for (int k = 0; k < T; k++) {
      const int8_t *p = x + k * stride + g * 128;
#pragma GCC unroll 4
      for (int i = 0; i < 4; i++) { lo[k][i & 1] = vdotq_s32(lo[k][i & 1], v[i], vld1q_s8(p + i * 16)); hi[k][i & 1] = vdotq_s32(hi[k][i & 1], v[i], vld1q_s8(p + 64 + i * 16)); }
    }
  }
#pragma GCC unroll 4
  for (int k = 0; k < T; k++) {
    const int32x4_t a = vaddq_s32(vaddq_s32(lo[k][0], lo[k][1]), vshlq_n_s32(vaddq_s32(hi[k][0], hi[k][1]), 7));
    acc[k] = vmlal_high_n_s32(vmlal_n_s32(acc[k], vget_low_s32(a), (int32_t)scale), a, (int32_t)scale);
  }
}
#define ACC int64x2_t
#define ACC_NONE vdupq_n_s64(0)
#define ACC_SUM vaddvq_s64
#endif
INLINE void bytes_row(const int8_t *w, const uint8_t *s, const int8_t *x, size_t stride, uint32_t cols, const int64_t *fix, const int T, int64_t *sums) {
  ACC acc[8], put = ACC_NONE;
  int64_t back[8] = {0};
#pragma GCC unroll 8
  for (int k = 0; k < T; k++) acc[k] = ACC_NONE;
  uint32_t c = 0;
  for (; c + A_SCALE <= cols; c += A_SCALE, s += 2) bytes_block(w + c, x + (size_t)c * 2, stride, s[0] | s[1] << 8, A_SCALE / 64, T, acc, fix + c / 8, &put);
  if (c < cols) bytes_block(w + c, x + (size_t)c * 2, stride, s[0] | s[1] << 8, (int)((cols - c) / 64), T, acc, fix + c / 8, &put);
  memcpy(back, &put, sizeof put);
  for (int k = 0; k < T; k++) sums[k] = ACC_SUM(acc[k]) + back[k] + WRONG;
}
// A few rows at a time for all the vectors, so that the weights are fetched once.
static void bytes(const int8_t *w, const uint8_t *s, uint32_t rows, uint32_t cols, const int8_t *x, uint32_t t, double *out, const int64_t *fix) {
  const size_t stride = (size_t)cols * 2, scales = (size_t)((cols + A_SCALE - 1) / A_SCALE) * 2;
#define ROWS(T) case T: for (uint32_t r = from; r < rows && r < from + 32; r++) { bytes_row(w + (size_t)r * cols, s + r * scales, x + k0 * stride, stride, cols, fix + k0, T, sums); for (int k = 0; k < T; k++) out[(size_t)(k0 + k) * rows + r] = (double)sums[k]; } break;
  for (uint32_t from = 0; from < rows; from += 32) for (uint32_t k0 = 0; k0 < t; k0 += AT_ONCE) {
    int64_t sums[8];
    switch (t - k0 > AT_ONCE ? AT_ONCE : t - k0) {
      ROWS(1) ROWS(2) ROWS(3) ROWS(4)
#if AT_ONCE == 8
      ROWS(5) ROWS(6) ROWS(7) ROWS(8)
#endif
    }
  }
}

// real/kernels.wat's matmul_rows: int8 weights times 12-bit inputs, rows r0 up to r1, [vector][row]. A row's sum fits in 32 bits.
#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
#define VEC __m512i
#define WIDE 32
#define NONE _mm512_setzero_si512()
#define LOADW(p) _mm512_cvtepi8_epi16(_mm256_loadu_si256((const __m256i *)(p)))
#define ADDTO(a, w, p) _mm512_dpwssd_epi32(a, w, _mm512_loadu_si512(p))
#define PLUS _mm512_add_epi32
#define SUM _mm512_reduce_add_epi32
#elif defined(__AVX2__)
static int32_t sum32(__m256i v) { __m128i a = _mm_add_epi32(_mm256_castsi256_si128(v), _mm256_extracti128_si256(v, 1)); a = _mm_add_epi32(a, _mm_shuffle_epi32(a, 0x4e)); return _mm_cvtsi128_si32(_mm_add_epi32(a, _mm_shuffle_epi32(a, 0xb1))); }
#define VEC __m256i
#define WIDE 16
#define NONE _mm256_setzero_si256()
#define LOADW(p) _mm256_cvtepi8_epi16(_mm_loadu_si128((const __m128i *)(p)))
#define ADDTO(a, w, p) _mm256_add_epi32(a, _mm256_madd_epi16(w, _mm256_loadu_si256((const __m256i *)(p))))
#define PLUS _mm256_add_epi32
#define SUM sum32
#define LANE 0 // its sixteen registers don't hold sixteen running sums, and an addition is there a cycle later anyway
#else
#define VEC int32x4_t
#define WIDE 8
#define NONE vdupq_n_s32(0)
#define LOADW(p) vmovl_s8(vld1_s8(p))
#define ADDTO(a, w, p) vmlal_high_s16(vmlal_s16(a, vget_low_s16(w), vld1_s16(p)), w, vld1q_s16(p))
#define PLUS vaddq_s32
#define SUM vaddvq_s32
#endif
#ifndef LANE
#define LANE u
#endif
// One row times T vectors. Four running sums for each, so that no addition waits for the one before it.
INLINE void row8(const int8_t *w, const int16_t *x, size_t cols, const int T, int32_t *sums) {
  VEC a[4][4];
#pragma GCC unroll 4
  for (int k = 0; k < T; k++) a[k][0] = a[k][1] = a[k][2] = a[k][3] = NONE;
  size_t c = 0;
  for (; c + 4 * WIDE <= cols; c += 4 * WIDE) {
#pragma GCC unroll 4
    for (int u = 0; u < 4; u++) {
      const VEC v = LOADW(w + c + u * WIDE);
#pragma GCC unroll 4
      for (int k = 0; k < T; k++) a[k][LANE] = ADDTO(a[k][LANE], v, x + k * cols + c + u * WIDE);
    }
  }
  for (int k = 0; k < T; k++) {
    int32_t s = SUM(PLUS(PLUS(a[k][0], a[k][1]), PLUS(a[k][2], a[k][3])));
    for (size_t i = c; i < cols; i++) s += w[i] * x[k * cols + i];
    sums[k] = s;
  }
}
static void rows8(const int8_t *w, uint32_t rows, uint32_t cols, const int16_t *x, uint32_t t, int32_t *out, uint32_t r0, uint32_t r1) {
  // Four vectors stay in the nearest cache while the rows go by, and a block of rows in the next one while the vectors do.
  for (uint32_t from = r0; from < r1; from += 64) for (uint32_t k = 0; k < t; k += 4) for (uint32_t r = from; r < r1 && r < from + 64; r++) {
    const int8_t *wr = w + (size_t)r * cols;
    const int16_t *xk = x + (size_t)k * cols;
    const int n = t - k > 4 ? 4 : (int)(t - k);
    int32_t sums[4];
    switch (n) { case 1: row8(wr, xk, cols, 1, sums); break; case 2: row8(wr, xk, cols, 2, sums); break; case 3: row8(wr, xk, cols, 3, sums); break; default: row8(wr, xk, cols, 4, sums); }
    for (int i = 0; i < n; i++) out[(size_t)(k + i) * rows + r] = sums[i];
  }
}

// real/past.wat: attention over the words already read, in float64 and in the same order, so the same bits. Multiply and add
// stay two steps; the compiler is told not to fuse them (-ffp-contract=off).
#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
#define PARTS 1
typedef __m512d D;
#define ZERO _mm512_setzero_pd()
#define ALL _mm512_set1_pd
#define WIDEN(p) _mm512_cvtps_pd(_mm256_loadu_ps(p))
#define TIMES _mm512_mul_pd
#define AND _mm512_add_pd
#define GET _mm512_loadu_pd
#define PUT _mm512_storeu_pd
#elif defined(__AVX2__)
#define PARTS 2
typedef __m256d D;
#define ZERO _mm256_setzero_pd()
#define ALL _mm256_set1_pd
#define WIDEN(p) _mm256_cvtps_pd(_mm_loadu_ps(p))
#define TIMES _mm256_mul_pd
#define AND _mm256_add_pd
#define GET _mm256_loadu_pd
#define PUT _mm256_storeu_pd
#else
#define PARTS 4
typedef float64x2_t D;
#define ZERO vdupq_n_f64(0)
#define ALL vdupq_n_f64
#define WIDEN(p) vcvt_f64_f32(vld1_f32(p))
#define TIMES vmulq_f64
#define AND vaddq_f64
#define GET vld1q_f64
#define PUT vst1q_f64
#endif
#define LANES (8 / PARTS)
// out[8b + j] = sum over d of q[d] * k[b][d][j]. Several blocks go side by side, so that no sum keeps the others waiting.
INLINE void blocks_of(const double *q, const float *k, size_t n, const int B, double *out) {
  D a[4][4];
  for (int b = 0; b < B; b++) for (int p = 0; p < PARTS; p++) a[b][p] = ZERO;
  for (size_t d = 0; d < n; d++) {
    const D x = ALL(q[d]);
#pragma GCC unroll 4
    for (int b = 0; b < B; b++)
#pragma GCC unroll 4
      for (int p = 0; p < PARTS; p++) a[b][p] = AND(a[b][p], TIMES(x, WIDEN(k + (b * n + d) * 8 + p * LANES)));
  }
  for (int b = 0; b < B; b++) for (int p = 0; p < PARTS; p++) PUT(out + b * 8 + p * LANES, a[b][p]);
}
static void score(const double *q, const float *k, uint32_t n, uint32_t blocks, double *out) {
  uint32_t b = 0;
  for (; b + 4 <= blocks; b += 4) blocks_of(q, k + (size_t)b * 8 * n, n, 4, out + b * 8);
  for (; b < blocks; b++) blocks_of(q, k + (size_t)b * 8 * n, n, 1, out + b * 8);
}
// out[d] = out[d] + p[0] * v[0][d] + p[1] * v[1][d] + ..., added in that order.
INLINE void words(const double *p, const float *v, size_t n, const int W, double *out) {
  size_t d = 0;
  for (; d + LANES <= n; d += LANES) {
    D a = GET(out + d);
#pragma GCC unroll 8
    for (int w = 0; w < W; w++) a = AND(a, TIMES(ALL(p[w]), WIDEN(v + w * n + d)));
    PUT(out + d, a);
  }
  for (; d < n; d++) for (int w = 0; w < W; w++) out[d] = out[d] + p[w] * (double)v[w * n + d];
}
static void mix(const double *p, const float *v, uint32_t n, uint32_t count, double *out) {
  uint32_t w = 0;
  for (; w + 8 <= count; w += 8) words(p + w, v + (size_t)w * n, n, 8, out);
  for (; w < count; w++) words(p + w, v + (size_t)w * n, n, 1, out);
}

// e^x in fdlibm's steps: the bits of model/exp.ts on every chip, LANES at a time. Beyond 700 either way it is done one by one.
static double exp1(double x) {
  union { double d; uint64_t u; } two;
  double hi = 0, lo = 0;
  const double size = fabs(x);
  int k = 0;
  if (x != x || x == 1) return x == 1 ? 2.718281828459045 : x;
  if (size >= 0.3465735912322998) {
    if (x < -745.13321910194110842) return 0;
    if (x > 709.782712893383973096) return HUGE_VAL;
    k = size < 1.0397205352783203 ? (x < 0 ? -1 : 1) : (int)(1.44269504088896338700 * x + (x < 0 ? -0.5 : 0.5));
    hi = x - k * 6.93147180369123816490e-1;
    lo = k * 1.90821492927058770002e-10;
    x = hi - lo;
  } else if (size < 3.725290298461914e-9) return 1 + x;
  const double t = x * x, c = x - t * (1.66666666666666019037e-1 + t * (-2.77777777770155933842e-3 + t * (6.61375632143793436117e-5 + t * (-1.65339022054652515390e-6 + t * 4.13813679705723846039e-8))));
  if (k == 0) return 1 - ((x * c) / (c - 2) - x);
  const double y = 1 - (lo - (x * c) / (2 - c) - hi);
  if (k == 1024) return y * 2 * 0x1p1023;
  if (k >= -1021) { two.u = (uint64_t)(0x3ff + k) << 52; return y * two.d; }
  two.u = (uint64_t)(0x3ff + k + 1000) << 52;
  return y * two.d * 0x1p-1000;
}
#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
#define LESS _mm512_sub_pd
#define SIZE _mm512_abs_pd
#define OVER _mm512_div_pd
#define MORE _mm512_max_pd
// k = trunc(v), and 2^k.
#define WHOLE(v) _mm512_roundscale_pd(v, _MM_FROUND_TO_ZERO | _MM_FROUND_NO_EXC)
#define TWO(k) _mm512_castsi512_pd(_mm512_slli_epi64(_mm512_castpd_si512(_mm512_add_pd(k, _mm512_set1_pd(0x1.8p52 + 1023))), 52))
#define WHERE_LESS(a, b, yes, no) _mm512_mask_blend_pd(_mm512_cmp_pd_mask(a, b, _CMP_LT_OQ), no, yes)
#elif defined(__AVX2__)
#define LESS _mm256_sub_pd
#define SIZE(v) _mm256_andnot_pd(_mm256_set1_pd(-0.0), v)
#define OVER _mm256_div_pd
#define MORE _mm256_max_pd
#define WHOLE(v) _mm256_round_pd(v, _MM_FROUND_TO_ZERO | _MM_FROUND_NO_EXC)
#define TWO(k) _mm256_castsi256_pd(_mm256_slli_epi64(_mm256_castpd_si256(_mm256_add_pd(k, _mm256_set1_pd(0x1.8p52 + 1023))), 52))
#define WHERE_LESS(a, b, yes, no) _mm256_blendv_pd(no, yes, _mm256_cmp_pd(a, b, _CMP_LT_OQ))
#else
#define LESS vsubq_f64
#define SIZE vabsq_f64
#define OVER vdivq_f64
#define MORE vmaxq_f64
#define WHOLE vrndq_f64
#define TWO(k) vreinterpretq_f64_s64(vshlq_n_s64(vreinterpretq_s64_f64(vaddq_f64(k, vdupq_n_f64(0x1.8p52 + 1023))), 52))
#define WHERE_LESS(a, b, yes, no) vbslq_f64(vcltq_f64(a, b), yes, no)
#endif
INLINE D exps(D x) {
  const D one = ALL(1), two = ALL(2), size = SIZE(x), side = WHERE_LESS(x, ZERO, ALL(-1), one);
  D k = WHOLE(AND(TIMES(ALL(1.44269504088896338700), x), TIMES(side, ALL(0.5))));
  k = WHERE_LESS(size, ALL(1.0397205352783203), side, k);
  k = WHERE_LESS(size, ALL(0.3465735912322998), ZERO, k);
  const D hi = LESS(x, TIMES(k, ALL(6.93147180369123816490e-1))), lo = TIMES(k, ALL(1.90821492927058770002e-10)), r = LESS(hi, lo), t = TIMES(r, r);
  D c = AND(ALL(-1.65339022054652515390e-6), TIMES(t, ALL(4.13813679705723846039e-8)));
  c = AND(ALL(6.61375632143793436117e-5), TIMES(t, c));
  c = AND(ALL(-2.77777777770155933842e-3), TIMES(t, c));
  c = AND(ALL(1.66666666666666019037e-1), TIMES(t, c));
  c = LESS(r, TIMES(t, c));
  const D y = TIMES(LESS(one, LESS(LESS(lo, OVER(TIMES(r, c), LESS(two, c))), hi)), TWO(k));
  return WHERE_LESS(size, ALL(3.725290298461914e-9), AND(one, x), y);
}
// Scores to shares: times inv, e^(score - highest), over their sum, which is added first to last.
static void shares(double *p, uint32_t count, double inv) {
  double most = -HUGE_VAL, least = HUGE_VAL, sum = 0;
  for (uint32_t j = 0; j < count; j++) { p[j] *= inv; if (p[j] > most) most = p[j]; if (p[j] < least) least = p[j]; }
  uint32_t j = 0;
  if (least - most > -700) for (; j + LANES <= count; j += LANES) PUT(p + j, exps(LESS(GET(p + j), ALL(most))));
  for (; j < count; j++) p[j] = exp1(p[j] - most);
  for (j = 0; j < count; j++) sum += p[j];
  for (j = 0; j + LANES <= count; j += LANES) PUT(p + j, OVER(GET(p + j), ALL(sum)));
  for (; j < count; j++) p[j] /= sum;
}
// One block of keys against Q words' queries, which lie `apart` from each other.
INLINE void asked(const double *q, size_t apart, const float *k, size_t n, const int Q, double *out, size_t room) {
  D a[4][4];
  for (int i = 0; i < Q; i++) for (int p = 0; p < PARTS; p++) a[i][p] = ZERO;
  for (size_t d = 0; d < n; d++) {
    D w[4];
#pragma GCC unroll 4
    for (int p = 0; p < PARTS; p++) w[p] = WIDEN(k + d * 8 + p * LANES);
#pragma GCC unroll 4
    for (int i = 0; i < Q; i++) {
      const D x = ALL(q[i * apart + d]);
#pragma GCC unroll 4
      for (int p = 0; p < PARTS; p++) a[i][p] = AND(a[i][p], TIMES(x, w[p]));
    }
  }
  for (int i = 0; i < Q; i++) for (int p = 0; p < PARTS; p++) PUT(out + i * room + p * LANES, a[i][p]);
}
// Four words' answers from the eight words at v, each added in order.
INLINE void told(const double *p, size_t room, const float *v, size_t n, double *out, size_t apart) {
  size_t d = 0;
  for (; d + LANES <= n; d += LANES) {
    D a[4];
#pragma GCC unroll 4
    for (int i = 0; i < 4; i++) a[i] = GET(out + i * apart + d);
#pragma GCC unroll 8
    for (int w = 0; w < 8; w++) {
      const D x = WIDEN(v + w * n + d);
#pragma GCC unroll 4
      for (int i = 0; i < 4; i++) a[i] = AND(a[i], TIMES(ALL(p[i * room + w]), x));
    }
#pragma GCC unroll 4
    for (int i = 0; i < 4; i++) PUT(out + i * apart + d, a[i]);
  }
  for (; d < n; d++) for (int i = 0; i < 4; i++) for (int w = 0; w < 8; w++) out[i * apart + d] = out[i * apart + d] + p[i * room + w] * (double)v[w * n + d];
}
// `look` for many words with a long way to look back. They all look at one stretch of it before any goes on to the next, so that the
// stretch comes out of memory once and not once for every four of them. Each sum is still added first word to last.
#define STRETCH 256
static void look_far(const double *q, size_t apart, const float *k, const float *v, uint32_t n, uint32_t wide, uint32_t t, uint32_t count, double inv, double *out, size_t outs, double *p, size_t room) {
  const uint32_t fours = t / 4 * 4, all = count + t - 1;
  for (uint32_t from = 0; from < all; from += STRETCH) for (uint32_t i = 0; i < t; i += 4) {
    const uint32_t many = i < fours ? 4 : t - i, last = (count + i + many - 1 + 7) / 8, end = (from + STRETCH) / 8 < last ? (from + STRETCH) / 8 : last;
    for (uint32_t b = from / 8; b < end; b++) {
      const float *kb = k + (size_t)b * 8 * n;
      if (many == 4) asked(q + i * apart, apart, kb, n, 4, p + i * room + b * 8, room);
      else for (uint32_t j = i; j < t; j++) asked(q + j * apart, apart, kb, n, 1, p + j * room + b * 8, room);
    }
  }
  for (uint32_t i = 0; i < t; i++) shares(p + i * room, count + i, inv);
  for (uint32_t from = 0; from < all; from += STRETCH) {
    for (uint32_t i = 0; i < fours; i += 4) {
      const uint32_t last = (count + i) / 8 * 8, end = from + STRETCH < last ? from + STRETCH : last;
      for (uint32_t w = from; w < end; w += 8) told(p + i * room + w, room, v + (size_t)w * wide, wide, out + i * outs, outs);
    }
    for (uint32_t i = fours; i < t; i++) {
      const uint32_t last = (count + i) / 8 * 8, end = from + STRETCH < last ? from + STRETCH : last;
      if (from < end) mix(p + i * room + from, v + (size_t)from * wide, wide, end - from, out + i * outs);
    }
  }
  for (uint32_t i = 0; i < t; i++) {
    const uint32_t w = i < fours ? (count + i / 4 * 4) / 8 * 8 : (count + i) / 8 * 8;
    mix(p + i * room + w, v + (size_t)w * wide, wide, count + i - w, out + i * outs);
  }
}
// One head for t neighbouring words: word i asks q[i] and looks at the first count + i words. Its answer goes to out[i], which starts at zero.
static void look(const double *q, size_t apart, const float *k, const float *v, uint32_t n, uint32_t wide, uint32_t t, uint32_t count, double inv, double *out, size_t outs) {
  const size_t room = ((size_t)(count + t - 1 + 7) / 8) * 8;
  if (t >= 8 && count > STRETCH) { double *p = malloc(sizeof *p * t * room); if (p) { look_far(q, apart, k, v, n, wide, t, count, inv, out, outs, p, room); free(p); return; } }
  double p[4 * room];
  for (uint32_t i = 0; i < t; i += 4) {
    const uint32_t many = t - i < 4 ? t - i : 4, least = count + i, blocks = (least + many - 1 + 7) / 8;
    const double *qi = q + i * apart;
    double *oi = out + i * outs;
    if (many == 4) {
      for (uint32_t b = 0; b < blocks; b++) asked(qi, apart, k + (size_t)b * 8 * n, n, 4, p + b * 8, room);
      for (uint32_t j = 0; j < 4; j++) shares(p + j * room, least + j, inv);
      uint32_t w = 0;
      for (; w + 8 <= least; w += 8) told(p + w, room, v + (size_t)w * wide, wide, oi, outs);
      for (uint32_t j = 0; j < 4; j++) mix(p + j * room + w, v + (size_t)w * wide, wide, least + j - w, oi + j * outs);
    } else for (uint32_t j = 0; j < many; j++) {
      score(qi + j * apart, k, n, (least + j + 7) / 8, p);
      shares(p, least + j, inv);
      mix(p, v, wide, least + j, oi + j * outs);
    }
  }
}

// What the floor does between the products, word by word, in the order moe.ts and arena.ts write it.
// y = w * (x * k), k = 1 / sqrt(mean of x's squares + eps), for each stretch of `per` numbers.
static void evened(const double *x, const double *w, uint32_t n, uint32_t per, double eps, double *y) {
  for (uint32_t o = 0; o < n; o += per) {
    double ss = 0;
    for (uint32_t i = 0; i < per; i++) ss += x[o + i] * x[o + i];
    const double k = 1 / sqrt(ss / per + eps);
    for (uint32_t i = 0; i < per; i++) y[o + i] = w[i] * (x[o + i] * k);
  }
}
#if defined(__AVX512VNNI__) && defined(__AVX512BW__)
#define UP(v) _mm512_roundscale_pd(v, _MM_FROUND_TO_POS_INF | _MM_FROUND_NO_EXC)
#elif defined(__AVX2__)
#define UP(v) _mm256_round_pd(v, _MM_FROUND_TO_POS_INF | _MM_FROUND_NO_EXC)
#else
#define UP vrndpq_f64
#endif
// One vector to 12-bit integers, rounded as Math.round does: halves go up. Returns the scale.
static double narrowed(const double *x, uint32_t n, int16_t *q) {
  D top = ZERO;
  uint32_t i = 0;
  double m = 0, v[8];
  for (; i + LANES <= n; i += LANES) top = MORE(top, SIZE(GET(x + i)));
  PUT(v, top);
  for (uint32_t j = 0; j < LANES; j++) if (v[j] > m) m = v[j];
  for (; i < n; i++) if (fabs(x[i]) > m) m = fabs(x[i]);
  const double s = m / 2047;
  if (s == 0) { memset(q, 0, n * sizeof *q); return 0; }
  for (i = 0; i + LANES <= n; i += LANES) {
    const D a = OVER(GET(x + i), ALL(s)), up = UP(a);
    PUT(v, WHERE_LESS(a, LESS(up, ALL(0.5)), LESS(up, ALL(1)), up));
    for (uint32_t j = 0; j < LANES; j++) q[i + j] = (int16_t)(v[j] > 2047 ? 2047 : v[j] < -2047 ? -2047 : v[j]);
  }
  for (; i < n; i++) {
    const double a = x[i] / s, up = ceil(a), r = a < up - 0.5 ? up - 1 : up;
    q[i] = (int16_t)(r > 2047 ? 2047 : r < -2047 ? -2047 : r);
  }
  return s;
}
// An expert's middle: gate / (1 + e^-gate) * up, for n numbers. e^-1 isn't one of fdlibm's special cases, but e^1 is.
static void gated(const double *g, const double *u, uint32_t n, double *h) {
  uint32_t i = 0;
  for (; i + LANES <= n; i += LANES) {
    int plain = 1;
    for (uint32_t j = i; j < i + LANES; j++) plain &= fabs(g[j]) < 700 && g[j] != -1;
    const D v = GET(g + i);
    if (plain) PUT(h + i, TIMES(OVER(v, AND(ALL(1), exps(LESS(ZERO, v)))), GET(u + i)));
    else for (uint32_t j = i; j < i + LANES; j++) h[j] = g[j] / (1 + exp1(-g[j])) * u[j];
  }
  for (; i < n; i++) h[i] = g[i] / (1 + exp1(-g[i])) * u[i];
}
// Turns every head by the angles of its place, then lays a key and a value down where `look` reads them.
static void turned(double *x, uint32_t heads, uint32_t n, const double *cos, const double *sin) {
  const uint32_t half = n / 2;
  for (uint32_t h = 0; h < heads; h++, x += n) for (uint32_t d = 0; d < half; d++) {
    const double a = x[d], b = x[d + half];
    x[d] = a * cos[d] - b * sin[d];
    x[d + half] = b * cos[d] + a * sin[d];
  }
}

// GLM's floor (glm/stretch.ts), whose matrices are 4-bit ones.
// Word i of t, evened out or not, made integers and laid out for `row`: eight words lie together, and so do their fixes.
static void ready(const double *x, uint32_t n, uint32_t i, uint32_t t, int16_t *q, int64_t *fix, double *scales) {
  int16_t *eight = q + (size_t)(i & ~7u) * n;
  int64_t *off = fix + (size_t)(i & ~7u) * (n / 64);
  scales[i] = narrowed(x, n, eight + (size_t)(i & 7) * n);
  take1(eight, n, off, i & 7);
  if (i == t - 1) none(n, off, (i & 7) + 1);
}
// Where a second packing would be: the first has a byte a weight.
#define BYTES ((const uint8_t *)1)
// Rows a up to a + n of a matrix of `rows`, packed once, twice or with a byte a weight, times up to eight words: row r of word k goes to y[k * apart + r].
static void rows_of(const uint8_t *const packed[2], size_t rows, uint32_t cols, uint32_t a, uint32_t n, const int16_t *x, uint32_t t, const int64_t *fix, const double *by, double *y, size_t apart) {
  const uint32_t blocks = cols / 64;
  double sums[(size_t)n * t];
  float unit[n];
  if (packed[1] == BYTES) {
    const uint8_t *w = packed[0], *s = w + rows * cols;
    const size_t scales = (size_t)((cols + A_SCALE - 1) / A_SCALE) * 2;
    bytes((const int8_t *)w + (size_t)a * cols, s + a * scales, n, cols, (const int8_t *)x, t, sums, fix);
    memcpy(unit, s + rows * scales + (size_t)a * 4, sizeof unit);
    for (uint32_t k = 0; k < t; k++) for (uint32_t r = 0; r < n; r++) y[(size_t)k * apart + r] = sums[(size_t)k * n + r] * unit[r] * by[k];
    return;
  }
  for (int c = 0; c < 2 && packed[c]; c++) {
    const uint8_t *w = packed[c], *s = w + rows * (cols / 2);
    matmul(w + (size_t)a * (cols / 2), s + (size_t)a * blocks * 2, n, cols, (const uint8_t *)x, t, sums, fix);
    memcpy(unit, s + rows * blocks * 2 + (size_t)a * 4, sizeof unit);
    for (uint32_t k = 0; k < t; k++) {
      const double *sk = sums + (size_t)k * n, scale = by[k];
      double *yk = y + (size_t)k * apart;
      if (c == 0) for (uint32_t r = 0; r < n; r++) yk[r] = sk[r] * unit[r] * scale;
      else for (uint32_t r = 0; r < n; r++) yk[r] += sk[r] * unit[r] * scale;
    }
  }
}
// A piece of a product: 0 its first piece, 1 rows, 2 columns, 3 the words, 4 their fixes, 5 how many, 6 their scales, 7 out, 8 the first packing, 9 the second or 0,
// 10 rows to a piece
static void piece(const double *v, uint32_t i) {
  const uint32_t rows = (uint32_t)v[1], step = (uint32_t)v[10], a = (i - (uint32_t)v[0]) * step, b = a + step < rows ? a + step : rows;
  const uint8_t *const packed[2] = {(const uint8_t *)(uintptr_t)v[8], (const uint8_t *)(uintptr_t)v[9]};
  rows_of(packed, rows, (uint32_t)v[2], a, b - a, (const int16_t *)(uintptr_t)v[3], (uint32_t)v[5], (const int64_t *)(uintptr_t)v[4], (const double *)(uintptr_t)v[6], (double *)(uintptr_t)v[7] + a, rows);
}
// Neighbours turned by the angles of a word's place, cosines first; the firsts of all pairs come out before the seconds.
static void pairs(const double *x, uint32_t rope, const double *by, double *y) {
  const uint32_t half = rope / 2;
  for (uint32_t i = 0; i < half; i++) {
    const double cos = by[i], sin = by[half + i], a = x[2 * i], b = x[2 * i + 1];
    y[i] = a * cos - b * sin;
    y[half + i] = b * cos + a * sin;
  }
}
// glm/notes.ts: looking back over the notes all heads share, [block of eight words][place][word], in float32. Multiply and add are one step,
// rounded once, which is as good as every chip with these instructions does it and does the same.
typedef float F8 __attribute__((vector_size(32)));
typedef float F8at __attribute__((vector_size(32), aligned(4), may_alias));
#define AT8(p) ((F8)*(const F8at *)(p))
#define TO8(p, v) (*(F8at *)(p) = (v))
#define ALL8(x) ((F8){x, x, x, x, x, x, x, x})
#define NEAR 32
// a + x * y, rounded once.
INLINE F8 fused(F8 a, F8 x, F8 y) {
#if defined(__FMA__)
  return (F8)_mm256_fmadd_ps((__m256)x, (__m256)y, (__m256)a);
#elif defined(__aarch64__)
  float32x4x2_t s, p, q;
  memcpy(&s, &a, 32); memcpy(&p, &x, 32); memcpy(&q, &y, 32);
  s.val[0] = vfmaq_f32(s.val[0], p.val[0], q.val[0]); s.val[1] = vfmaq_f32(s.val[1], p.val[1], q.val[1]);
  memcpy(&a, &s, 32);
  return a;
#else
  for (int i = 0; i < 8; i++) a[i] = fmaf(x[i], y[i], a[i]);
  return a;
#endif
}
// H heads' questions, side by side at q, to B blocks of notes: word j of block b scores s[head * room + 8b + j]. Eight sums at a time fill the registers.
INLINE void they_ask(const float *q, const float *k, size_t n, const int H, const int B, float *s, size_t room) {
  F8 a[H][B];
  for (int h = 0; h < H; h++) for (int b = 0; b < B; b++) a[h][b] = ALL8(0);
  for (size_t d = 0; d < n; d++)
#pragma GCC unroll 8
    for (int b = 0; b < B; b++) {
      const F8 w = AT8(k + (b * n + d) * 8);
#pragma GCC unroll 4
      for (int h = 0; h < H; h++) a[h][b] = fused(a[h][b], ALL8(q[d * H + h]), w);
    }
  for (int h = 0; h < H; h++) for (int b = 0; b < B; b++) TO8(s + h * room + b * 8, a[h][b]);
}
// The same for the blocks from one up to another.
INLINE void ask_all(const float *q, const float *k, size_t n, const int H, uint32_t from, uint32_t to, float *s, size_t room) {
  uint32_t b = from;
  for (; b + 8 / H <= to; b += 8 / H) they_ask(q, k + (size_t)b * 8 * n, n, H, 8 / H, s + b * 8, room);
  for (; b < to; b++) they_ask(q, k + (size_t)b * 8 * n, n, H, 1, s + b * 8, room);
}
// B blocks added to H heads' mixtures, each word by its share, one sum for each word of a block. A note is fetched once for all of them.
INLINE void mix_in(const float *p, size_t room, const float *k, size_t n, size_t wide, const int H, const int B, float *sums) {
  F8 by[H][B];
  for (int h = 0; h < H; h++) for (int b = 0; b < B; b++) by[h][b] = AT8(p + h * room + b * 8);
  for (size_t d = 0; d < wide; d++) {
    F8 a[H];
#pragma GCC unroll 4
    for (int h = 0; h < H; h++) a[h] = AT8(sums + (h * wide + d) * 8);
#pragma GCC unroll 4
    for (int b = 0; b < B; b++) {
      const F8 w = AT8(k + (b * n + d) * 8);
#pragma GCC unroll 4
      for (int h = 0; h < H; h++) a[h] = fused(a[h], by[h][b], w);
    }
#pragma GCC unroll 4
    for (int h = 0; h < H; h++) TO8(sums + (h * wide + d) * 8, a[h]);
  }
}
// The same for the blocks from one up to another.
INLINE void mix_all(const float *p, size_t room, const float *k, size_t n, size_t wide, const int H, const int B, uint32_t from, uint32_t to, float *sums) {
  uint32_t b = from;
  for (; b + B <= to; b += B) mix_in(p + b * 8, room, k + (size_t)b * 8 * n, n, wide, H, B, sums);
  for (; b < to; b++) mix_in(p + b * 8, room, k + (size_t)b * 8 * n, n, wide, H, 1, sums);
}
// New words are written down: 1 what the short product says of them, 3 and 4 how it is evened out, 5 the notes.
static void write_down(const double *v) {
  const uint32_t rope = (uint32_t)v[10], latent = (uint32_t)v[12], t = (uint32_t)v[14], first = (uint32_t)v[15], n = latent + rope;
  double all[n];
  for (uint32_t i = 0; i < t; i++) {
    const double *x = (const double *)(uintptr_t)v[1] + (size_t)i * n;
    float *lane = (float *)(uintptr_t)v[5] + (size_t)((first + i) >> 3) * 8 * n + ((first + i) & 7);
    evened(x, (const double *)(uintptr_t)v[3], latent, latent, v[4], all);
    pairs(x + latent, rope, (const double *)(uintptr_t)v[2] + (size_t)i * rope, all + latent);
    for (uint32_t d = 0; d < n; d++) lane[8 * d] = (float)all[d];
  }
}
// A few heads look back for a few of t new words, 20 numbers: 0 queries, 2 angles, 5 the notes, 6 the first lap's or 0, 7 how many of its own words a second lap sees, 8 four
// packings a head (two of its key matrix turned around, two of its value matrix), 9 and 10 a question's two parts, 11 a value's width, 12 what keys and values are made
// of, 13 heads, 14 words, 15 the first one's place, 16 inv, 17 the answers, 18 heads to a piece: 4, 2 or 1,
// 19 words to a piece
static void look_back(const double *v, uint32_t g) {
  const uint32_t nope = (uint32_t)v[9], rope = (uint32_t)v[10], value = (uint32_t)v[11], latent = (uint32_t)v[12], heads = (uint32_t)v[13], n = latent + rope;
  const uint32_t few = (uint32_t)v[18], pieces = (heads + few - 1) / few, w0 = g / pieces * (uint32_t)v[19], left = (uint32_t)v[14] - w0, t = left < (uint32_t)v[19] ? left : (uint32_t)v[19], first = (uint32_t)v[15] + w0;
  const uint32_t h0 = g % pieces * few, H = heads - h0 < few ? heads - h0 : few, most = nope > latent ? nope : latent, banks = v[6] != 0 ? 2 : 1, window = (uint32_t)v[7];
  const float *notes[2] = {(const float *)(uintptr_t)v[banks == 2 ? 6 : 5], (const float *)(uintptr_t)v[5]};
  const size_t room = ((size_t)(first + t + 7) / 8 + 3) / 4 * 32, line = (size_t)heads * (nope + rope), each = few * room * banks;
  const double *queries = (const double *)(uintptr_t)v[0] + w0 * line, *angles = (const double *)(uintptr_t)v[2] + (size_t)w0 * rope;
  double *answers = (double *)(uintptr_t)v[17] + (size_t)w0 * heads * value;
  float *asked = calloc((size_t)t * n * few, 4), *s = malloc(t * each * 4), *sums = calloc((size_t)t * few * latent * 8, 4);
  double *own = malloc(sizeof *own * room * banks), *mixed = malloc(sizeof *mixed * 8 * most), *turned = malloc(sizeof *turned * rope);
  int16_t *q = malloc((size_t)16 * most);
  int64_t *fix = malloc((size_t)8 * 8 * (most / 64));
  double by[8];
  for (uint32_t h = 0; h < H; h++) {
    const double *m = (const double *)(uintptr_t)v[8] + (size_t)(h0 + h) * 4;
    const uint8_t *const keys[2] = {(const uint8_t *)(uintptr_t)m[0], (const uint8_t *)(uintptr_t)m[1]};
    for (uint32_t i = 0; i < t; i += 8) {
      const uint32_t some = t - i < 8 ? t - i : 8;
      for (uint32_t w = 0; w < some; w++) ready(queries + (i + w) * line + (size_t)(h0 + h) * (nope + rope), nope, w, some, q, fix, by);
      rows_of(keys, latent, nope, 0, latent, q, some, fix, by, mixed, latent);
      for (uint32_t w = 0; w < some; w++) {
        float *a = asked + (size_t)(i + w) * n * few + h;
        for (uint32_t d = 0; d < latent; d++) a[d * few] = (float)mixed[(size_t)w * latent + d];
        pairs(queries + (i + w) * line + (size_t)(h0 + h) * (nope + rope) + nope, rope, angles + (size_t)(i + w) * rope, turned);
        for (uint32_t d = 0; d < rope; d++) a[(latent + d) * few] = (float)turned[d];
      }
    }
  }
  // One stretch of the notes after another, for all words that look at it, so that it comes out of memory once.
  for (uint32_t c = 0; c < banks; c++) for (uint32_t from = 0; from < room / 8; from += NEAR) for (uint32_t i = 0; i < t; i++) {
    const uint32_t count = first + i + 1, start = c + 1 == banks && banks == 2 && count > window ? (count - window) / 8 : 0, blocks = (count + 7) / 8, end = from + NEAR < blocks ? from + NEAR : blocks;
    const uint32_t b = from > start ? from : start;
    const float *qi = asked + (size_t)i * n * few;
    float *si = s + i * each + c * few * room;
    if (few == 4) ask_all(qi, notes[c], n, 4, b, end, si, room);
    else if (few == 2) ask_all(qi, notes[c], n, 2, b, end, si, room);
    else ask_all(qi, notes[c], n, 1, b, end, si, room);
  }
  for (uint32_t i = 0; i < t; i++) for (uint32_t h = 0; h < H; h++) {
    const uint32_t count = first + i + 1, skip = banks == 2 && count > window ? count - window : 0, all = banks == 2 ? count + (count - skip) : count;
    float *a = s + i * each + h * room, *b = a + few * room;
    for (uint32_t j = 0; j < count; j++) own[j] = a[j];
    if (banks == 2) for (uint32_t j = skip; j < count; j++) own[count + j - skip] = b[j];
    shares(own, all, v[16]);
    for (uint32_t j = 0; j < count; j++) a[j] = (float)own[j];
    for (size_t j = count; j < room; j++) a[j] = 0;
    if (banks == 2) { memset(b, 0, room * sizeof *b); for (uint32_t j = skip; j < count; j++) b[j] = (float)own[count + j - skip]; }
  }
  double *found = calloc((size_t)t * H * latent, 8);
  for (uint32_t c = 0; c < banks; c++) {
    if (c) memset(sums, 0, (size_t)t * few * latent * 32);
    for (uint32_t from = 0; from < room / 8; from += NEAR) for (uint32_t i = 0; i < t; i++) {
      const uint32_t count = first + i + 1, start = c && count > window ? (count - window) / 8 : 0, blocks = (count + 7) / 8, end = from + NEAR < blocks ? from + NEAR : blocks;
      const uint32_t b = from > start ? from : start;
      const float *p = s + i * each + c * few * room;
      float *to = sums + (size_t)i * few * latent * 8;
      if (few == 4) mix_all(p, room, notes[c], n, latent, 4, 2, b, end, to);
      else if (few == 2) mix_all(p, room, notes[c], n, latent, 2, 4, b, end, to);
      else mix_all(p, room, notes[c], n, latent, 1, 4, b, end, to);
    }
    for (uint32_t i = 0; i < t; i++) for (uint32_t h = 0; h < H; h++) for (uint32_t d = 0; d < latent; d++) {
      const float *a = sums + (((size_t)i * few + h) * latent + d) * 8;
      double all = 0;
      for (int j = 0; j < 8; j++) all += a[j];
      found[((size_t)i * H + h) * latent + d] += all;
    }
  }
  for (uint32_t h = 0; h < H; h++) {
    const double *m = (const double *)(uintptr_t)v[8] + (size_t)(h0 + h) * 4;
    const uint8_t *const values[2] = {(const uint8_t *)(uintptr_t)m[2], (const uint8_t *)(uintptr_t)m[3]};
    for (uint32_t i = 0; i < t; i += 8) {
      const uint32_t some = t - i < 8 ? t - i : 8;
      for (uint32_t w = 0; w < some; w++) ready(found + ((size_t)(i + w) * H + h) * latent, latent, w, some, q, fix, by);
      rows_of(values, value, latent, 0, value, q, some, fix, by, answers + ((size_t)i * heads + h0 + h) * value, (size_t)heads * value);
    }
  }
  free(asked); free(s); free(sums); free(own); free(mixed); free(turned); free(q); free(fix); free(found);
}
// glm/seek.ts: what an index's heads make together of a stretch of words. 1 the questions side by side, 2 how much each head has to say, 3 what is kept of the words, 4 numbers a
// word, 5 heads, 6 blocks of eight words, 7 scale, 8 the answers, 9 blocks a piece
static void worth(const double *v, uint32_t g) {
  const uint32_t n = (uint32_t)v[4], heads = (uint32_t)v[5], step = (uint32_t)v[9], from = g * step, blocks = (uint32_t)v[6] - from < step ? (uint32_t)v[6] - from : step;
  const float *asked = (const float *)(uintptr_t)v[1], *k = (const float *)(uintptr_t)v[3] + (size_t)from * 8 * n;
  double *out = (double *)(uintptr_t)v[8] + (size_t)from * 8;
  const size_t room = (size_t)step * 8;
  float *q = malloc((size_t)16 * n), *s = malloc(room * 16);
  memset(out, 0, (size_t)blocks * 64);
  for (uint32_t h = 0; h < heads; h += 4) {
    const uint32_t H = heads - h < 4 ? heads - h : 4;
    if (H == 4) { for (uint32_t d = 0; d < n; d++) for (int j = 0; j < 4; j++) q[d * 4 + j] = asked[(size_t)(h + j) * n + d]; ask_all(q, k, n, 4, 0, blocks, s, room); }
    else for (uint32_t j = 0; j < H; j++) ask_all(asked + (size_t)(h + j) * n, k, n, 1, 0, blocks, s + j * room, room);
    for (uint32_t j = 0; j < H; j++) {
      const double by = ((const double *)(uintptr_t)v[2])[h + j], scale = v[7];
      const float *a = s + j * room;
      for (uint32_t i = 0; i < blocks * 8; i++) out[i] += by * ((double)(a[i] > 0 ? a[i] : 0) * scale);
    }
  }
  free(q); free(s);
}
// Words an index picked laid side by side, eight to a block: 1 the notes, 2 where to, 3 numbers a word, 4 the places, 5 how many
static void gathered(const double *v, uint32_t b) {
  const uint32_t n = (uint32_t)v[3], many = (uint32_t)v[5] - b * 8 < 8 ? (uint32_t)v[5] - b * 8 : 8;
  const int32_t *picks = (const int32_t *)(uintptr_t)v[4] + (size_t)b * 8;
  const float *from[8];
  float *to = (float *)(uintptr_t)v[2] + (size_t)b * 8 * n;
  for (uint32_t j = 0; j < 8; j++) { const int32_t at = picks[j < many ? j : 0]; from[j] = (const float *)(uintptr_t)v[1] + (size_t)(at >> 3) * 8 * n + (at & 7); }
  for (size_t d = 0; d < (size_t)n * 8; d += 8) for (int j = 0; j < 8; j++) to[d + j] = from[j][d];
}
// Rows of published weights times one word, in the four sums floor.ts's `product` keeps.
INLINE void sums4(const float *w, uint32_t n, const double *x, const int R, double *out) {
  double a[4][4] = {{0}};
  uint32_t i = 0;
  for (; i + 4 <= n; i += 4)
#pragma GCC unroll 4
    for (int r = 0; r < R; r++)
#pragma GCC unroll 4
      for (int j = 0; j < 4; j++) a[r][j] += w[(size_t)r * n + i + j] * x[i + j];
  for (int r = 0; r < R; r++) {
    for (uint32_t j = i; j < n; j++) a[r][0] += w[(size_t)r * n + j] * x[j];
    out[r] = a[r][0] + a[r][1] + a[r][2] + a[r][3];
  }
}

// u / (1 + e^-x) of n values: the steps of glm/delta.ts. The answers may take the place of either.
static void squashed(const double *x, const double *u, uint32_t n, double *y) {
  uint32_t i = 0;
  for (; i + LANES <= n; i += LANES) {
    int plain = 1;
    for (uint32_t j = i; j < i + LANES; j++) plain &= fabs(x[j]) < 700 && x[j] != -1;
    if (plain) PUT(y + i, OVER(GET(u + i), AND(ALL(1), exps(LESS(ZERO, GET(x + i))))));
    else for (uint32_t j = i; j < i + LANES; j++) y[j] = u[j] / (1 + exp1(-x[j]));
  }
  for (; i < n; i++) y[i] = u[i] / (1 + exp1(-x[i]));
}
// One word through one head's table, n rows and columns: glm/delta.wat, in the same order, a row at a time.
static void word_in(const float *restrict from, float *restrict to, float *restrict kp, float *restrict vp, const float *restrict k, const float *restrict q, const float *restrict g, const float *restrict val, float beta, uint32_t n, float *restrict out) {
  float held[n], qk = 0;
  memset(held, 0, sizeof held);
  memset(out, 0, n * sizeof *out);
  for (uint32_t r = 0; r < n; r++) qk += q[r] * k[r];
  for (uint32_t r = 0; r < n; r++) {
    const float a = kp[r], gr = g[r], kr = k[r], qr = q[r], *restrict was = from + (size_t)r * n;
    float *restrict is = to + (size_t)r * n;
    for (uint32_t c = 0; c < n; c++) {
      const float x = (was[c] + a * vp[c]) * gr;
      is[c] = x;
      held[c] += kr * x;
      out[c] += qr * x;
    }
  }
  for (uint32_t c = 0; c < n; c++) { const float more = (val[c] - held[c]) * beta; vp[c] = more; out[c] += qk * more; }
  memcpy(kp, k, n * sizeof *k);
}
// The same where the table is written over itself.
static void word_on(float *restrict at, float *restrict kp, float *restrict vp, const float *restrict k, const float *restrict q, const float *restrict g, const float *restrict val, float beta, uint32_t n, float *restrict out) {
  float held[n], qk = 0;
  memset(held, 0, sizeof held);
  memset(out, 0, n * sizeof *out);
  for (uint32_t r = 0; r < n; r++) qk += q[r] * k[r];
  for (uint32_t r = 0; r < n; r++) {
    const float a = kp[r], gr = g[r], kr = k[r], qr = q[r];
    float *restrict is = at + (size_t)r * n;
    for (uint32_t c = 0; c < n; c++) {
      const float x = (is[c] + a * vp[c]) * gr;
      is[c] = x;
      held[c] += kr * x;
      out[c] += qr * x;
    }
  }
  for (uint32_t c = 0; c < n; c++) { const float more = (val[c] - held[c]) * beta; vp[c] = more; out[c] += qk * more; }
  memcpy(kp, k, n * sizeof *k);
}
// One head of a layer that keeps tables takes new words in, the numbers of job 16.
static void table_of(const double *v, uint32_t h) {
  const uint32_t heads = (uint32_t)v[16], n = (uint32_t)v[17], conv = (uint32_t)v[18], t = (uint32_t)v[19], all = heads * n, at = h * n;
  const double *raw[3] = {(const double *)(uintptr_t)v[0], (const double *)(uintptr_t)v[1], (const double *)(uintptr_t)v[2]}, *fs = (const double *)(uintptr_t)v[3], *gates = (const double *)(uintptr_t)v[4], *bs = (const double *)(uintptr_t)v[5], *before = (const double *)(uintptr_t)v[6];
  const float *mix = (const float *)(uintptr_t)v[7], *bias = (const float *)(uintptr_t)v[9] + at, *norm = (const float *)(uintptr_t)v[10];
  const double pace = ((const double *)(uintptr_t)v[8])[h], low = v[11], eps = v[12], root = 1 / sqrt(n);
  const float *from = (const float *)(uintptr_t)v[13];
  float *to = (float *)(uintptr_t)v[14], *kp = to + (size_t)all * n + at, *vp = kp + all;
  double *outs = (double *)(uintptr_t)v[15];
  memcpy(kp, from + (size_t)all * n + at, n * sizeof *kp);
  memcpy(vp, from + (size_t)all * n + all + at, n * sizeof *vp);
  from += (size_t)at * n; to += (size_t)at * n;
  float mixed[3][n], g[n], out[n];
  double sum[n], y[n];
  for (uint32_t i = 0; i < t; i++) {
    for (int m = 0; m < 3; m++) {
      const float *w = mix + ((size_t)m * all + at) * conv;
      memset(sum, 0, sizeof sum);
      for (uint32_t j = 0; j < conv; j++) {
        const int64_t word = (int64_t)i + j + 1 - conv;
        const double *x = word < 0 ? before + ((size_t)(word + conv - 1) * 3 + m) * all + at : raw[m] + (size_t)word * all + at;
        for (uint32_t d = 0; d < n; d++) sum[d] += w[d * conv + j] * x[d];
      }
      squashed(sum, sum, n, y);
      for (uint32_t d = 0; d < n; d++) mixed[m][d] = (float)y[d];
    }
    float *q = mixed[0], *k = mixed[1];
    double qq = 0, kk = 0;
    for (uint32_t d = 0; d < n; d++) { qq += (double)q[d] * q[d]; kk += (double)k[d] * k[d]; }
    const double qs = root / sqrt(qq + 1e-6), ks = 1 / sqrt(kk + 1e-6);
    for (uint32_t d = 0; d < n; d++) { q[d] = (float)(q[d] * qs); k[d] = (float)(k[d] * ks); }
    for (uint32_t d = 0; d < n; d++) sum[d] = pace * (fs[(size_t)i * all + at + d] + bias[d]);
    for (uint32_t d = 0; d < n; d++) y[d] = low;
    squashed(sum, y, n, sum);
    uint32_t d = 0;
    for (; d + LANES <= n; d += LANES) PUT(y + d, exps(GET(sum + d)));
    for (; d < n; d++) y[d] = exp1(sum[d]);
    for (d = 0; d < n; d++) g[d] = (float)y[d];
    const float beta = (float)(1 / (1 + exp1(-bs[(size_t)i * heads + h])));
    if (i) word_on(to, kp, vp, k, q, g, mixed[2], beta, n, out); else word_in(from, to, kp, vp, k, q, g, mixed[2], beta, n, out);
    double square = 0;
    for (d = 0; d < n; d++) square += (double)out[d] * out[d];
    const double even = 1 / sqrt(square / n + eps);
    for (d = 0; d < n; d++) sum[d] = out[d] * even * norm[d];
    squashed(gates + (size_t)i * all + at, sum, n, outs + (size_t)i * all + at);
  }
}

// Node's side. These few declarations are Node-API's own, which keeps them the same from version to version; written out, no
// headers have to be there where this is compiled.
typedef struct napi_env__ *napi_env;
typedef struct napi_value__ *napi_value;
typedef struct napi_callback_info__ *napi_callback_info;
typedef napi_value (*napi_callback)(napi_env, napi_callback_info);
int napi_get_cb_info(napi_env, napi_callback_info, size_t *, napi_value *, napi_value *, void **);
int napi_get_value_double(napi_env, napi_value, double *);
int napi_create_double(napi_env, double, napi_value *);
int napi_create_string_utf8(napi_env, const char *, size_t, napi_value *);
int napi_get_typedarray_info(napi_env, napi_value, int *, size_t *, void **, napi_value *, size_t *);
int napi_create_function(napi_env, const char *, size_t, napi_callback, void *, napi_value *);
int napi_set_named_property(napi_env, napi_value, const char *, napi_value);
int napi_throw_error(napi_env, const char *, const char *);

static int numbers(napi_env env, napi_callback_info info, size_t want, double *v) {
  napi_value a[16];
  size_t n = 16;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  for (size_t i = 0; i < want; i++) if (i >= n || napi_get_value_double(env, a[i], v + i)) { napi_throw_error(env, NULL, "the kernel takes numbers"); return 0; }
  return 1;
}
#define AT(i) (base + (size_t)v[i])
// at(view): where a block of memory is.
static napi_value where(napi_env env, napi_callback_info info) {
  napi_value a[1], out = NULL;
  size_t n = 1;
  void *data = NULL;
  napi_get_cb_info(env, info, &n, a, NULL, NULL);
  if (n < 1 || napi_get_typedarray_info(env, a[0], NULL, NULL, &data, NULL, NULL) || !data) napi_throw_error(env, NULL, "not a view of memory");
  else napi_create_double(env, (double)(uintptr_t)data, &out);
  return out;
}
// take(base, x, t, cols, fix)
static napi_value node_take(napi_env env, napi_callback_info info) {
  double v[5];
  if (numbers(env, info, 5, v)) { uint8_t *base = (uint8_t *)(uintptr_t)v[0]; take((int16_t *)AT(1), (uint32_t)v[2], (uint32_t)v[3], (int64_t *)AT(4)); }
  return NULL;
}
// matmul(base, w, s, rows, cols, x, t, out, fix)
static napi_value node_matmul(napi_env env, napi_callback_info info) {
  double v[9];
  if (numbers(env, info, 9, v)) { uint8_t *base = (uint8_t *)(uintptr_t)v[0]; matmul(AT(1), AT(2), (uint32_t)v[3], (uint32_t)v[4], AT(5), (uint32_t)v[6], (double *)AT(7), (int64_t *)AT(8)); }
  return NULL;
}
// bytes(base, w, s, rows, cols, x, t, out, fix)
static napi_value node_bytes(napi_env env, napi_callback_info info) {
  double v[9];
  if (numbers(env, info, 9, v)) { uint8_t *base = (uint8_t *)(uintptr_t)v[0]; bytes((int8_t *)AT(1), AT(2), (uint32_t)v[3], (uint32_t)v[4], (int8_t *)AT(5), (uint32_t)v[6], (double *)AT(7), (int64_t *)AT(8)); }
  return NULL;
}
// rows8(base, w, rows, cols, x, t, out, r0, r1)
static napi_value node_rows8(napi_env env, napi_callback_info info) {
  double v[9];
  if (numbers(env, info, 9, v)) { uint8_t *base = (uint8_t *)(uintptr_t)v[0]; rows8((int8_t *)AT(1), (uint32_t)v[2], (uint32_t)v[3], (int16_t *)AT(4), (uint32_t)v[5], (int32_t *)AT(6), (uint32_t)v[7], (uint32_t)v[8]); }
  return NULL;
}
// score(base, q, k, n, blocks, out)
static napi_value node_score(napi_env env, napi_callback_info info) {
  double v[6];
  if (numbers(env, info, 6, v)) { uint8_t *base = (uint8_t *)(uintptr_t)v[0]; score((double *)AT(1), (float *)AT(2), (uint32_t)v[3], (uint32_t)v[4], (double *)AT(5)); }
  return NULL;
}
// mix(base, p, v, n, count, out)
static napi_value node_mix(napi_env env, napi_callback_info info) {
  double v[6];
  if (numbers(env, info, 6, v)) { uint8_t *base = (uint8_t *)(uintptr_t)v[0]; mix((double *)AT(1), (float *)AT(2), (uint32_t)v[3], (uint32_t)v[4], (double *)AT(5)); }
  return NULL;
}
// job(kind, twelve numbers, from, to): a piece of one of the jobs the floor's threads share (real/arena.ts). Memory is given by whole addresses.
#define P(T, i) ((T *)(uintptr_t)v[i])
#define U(i) ((uint32_t)v[i])
// One head looks back. The numbers are those of job 1.
static void head(const double *v, uint32_t h) {
  const uint32_t n = U(5), wide = U(6), heads = U(7);
  const float *k = P(float, 2) + (size_t)(h / U(8)) * (size_t)v[3];
  look(P(double, 1) + (size_t)h * n, (size_t)heads * n, k, k + (size_t)v[4], n, wide, U(9), U(10), v[11], P(double, 12) + (size_t)h * wide, (size_t)heads * wide);
}
static napi_value node_job(napi_env env, napi_callback_info info) {
  double v[15];
  if (!numbers(env, info, 15, v)) return NULL;
  const uint32_t from = U(13), to = U(14);
  if (v[0] == 1) {
    // Heads look back: 1 queries, 2 the first head's keys, 3 floats from one kept head to the next, 4 its values after its keys, 5 a key's width,
    // 6 a value's, 7 heads, 8 heads a key, 9 words, 10 how far the first looks, 11 inv, 12 the answers
    for (uint32_t h = from; h < to; h++) head(v, h);
  } else if (v[0] == 9) {
    // The same for several conversations: 1 the twelve numbers of each, 2 heads
    for (uint32_t i = from; i < to; i++) head(P(double, 1) + (size_t)(i / U(2)) * 12 - 1, i % U(2));
  } else if (v[0] == 2) {
    // Words evened out and made integers: 1 x, 2 weights or 0, 3 width, 4 eps, 5 the evened numbers (when there are weights), 6 integers, 7 scales
    const uint32_t n = U(3);
    for (uint32_t i = from; i < to; i++) {
      const double *x = P(double, 1) + (size_t)i * n;
      if (v[2] != 0) { double *y = P(double, 5) + (size_t)i * n; evened(x, P(double, 2), n, n, v[4], y); x = y; }
      P(double, 7)[i] = narrowed(x, n, P(int16_t, 6) + (size_t)i * n);
    }
  } else if (v[0] == 3) {
    // A product's sums to numbers: 1 sums, 2 row scales, 3 rows, 4 word scales, 5 out
    const uint32_t n = U(3);
    for (uint32_t i = from; i < to; i++) {
      const int32_t *a = P(int32_t, 1) + (size_t)i * n;
      const double *s = P(double, 2), by = P(double, 4)[i];
      double *y = P(double, 5) + (size_t)i * n;
      for (uint32_t r = 0; r < n; r++) y[r] = a[r] * s[r] * by;
    }
  } else if (v[0] == 4) {
    // Queries or keys evened out and turned: 1 x, 2 weights, 3 heads, 4 a head's width, 5 numbers evened out together, 6 eps, 7 cosines, 8 sines
    const uint32_t heads = U(3), n = U(4), all = heads * n;
    for (uint32_t i = from; i < to; i++) {
      double *x = P(double, 1) + (size_t)i * all;
      evened(x, P(double, 2), all, U(5), v[6], x);
      turned(x, heads, n, P(double, 7) + (size_t)i * (n / 2), P(double, 8) + (size_t)i * (n / 2));
    }
  } else if (v[0] == 5) {
    // Experts' answers added to words: 1 x, 2 width, 3 where each answer is, word by word, 4 their weights, 5 how many a word
    const uint32_t n = U(2), many = U(5);
    double y[n];
    for (uint32_t i = from; i < to; i++) {
      double *x = P(double, 1) + (size_t)i * n;
      memset(y, 0, sizeof y);
      for (uint32_t k = 0; k < many; k++) {
        const float *o = (const float *)(uintptr_t)P(double, 3)[(size_t)i * many + k];
        const double w = P(double, 4)[(size_t)i * many + k];
        for (uint32_t d = 0; d < n; d++) y[d] += w * o[d];
      }
      for (uint32_t d = 0; d < n; d++) x[d] += y[d];
    }
  } else if (v[0] == 6) {
    // Keys and values laid down where heads read them: 1 the first head's keys, 2 floats from one head to the next, 3 its values after its keys,
    // 4 a key's width, 5 a value's, 6 words, 7 the first one's place, 8 keys, 9 values, 10 heads
    const uint32_t n = U(4), wide = U(5), t = U(6), first = U(7), heads = U(10);
    for (uint32_t h = from; h < to; h++) for (uint32_t i = 0; i < t; i++) {
      const uint32_t at = first + i;
      float *f = P(float, 1) + (size_t)h * (size_t)v[2], *lane = f + (size_t)(at >> 3) * 8 * n + (at & 7), *kept = f + (size_t)v[3] + (size_t)at * wide;
      const double *k = P(double, 8) + ((size_t)i * heads + h) * n, *w = P(double, 9) + ((size_t)i * heads + h) * wide;
      for (uint32_t d = 0; d < n; d++) lane[8 * d] = (float)k[d];
      for (uint32_t d = 0; d < wide; d++) kept[d] = (float)w[d];
    }
  } else if (v[0] == 8) {
    // The middle of an expert, made integers: 1 gate, 2 up, 3 width, 4 integers, 5 scales
    const uint32_t n = U(3);
    double h[n];
    for (uint32_t i = from; i < to; i++) {
      gated(P(double, 1) + (size_t)i * n, P(double, 2) + (size_t)i * n, n, h);
      P(double, 5)[i] = narrowed(h, n, P(int16_t, 4) + (size_t)i * n);
    }
  } else if (v[0] == 7) {
    // Rows in blocks of eight times words: 1 words, 2 width, 3 rows, 4 blocks, 5 out
    const uint32_t n = U(2), blocks = U(4);
    for (uint32_t i = from; i < to; i++) score(P(double, 1) + (size_t)i * n, P(float, 3), n, blocks, P(double, 5) + (size_t)i * 8 * blocks);
  } else if (v[0] == 10) {
    // Pieces of several 4-bit products: 1 the eleven numbers of each, 2 how many
    const double *each = P(double, 1), *p = each + (U(2) - 1) * 11;
    for (uint32_t i = to; i-- > from;) { while (p > each && i < p[0]) p -= 11; piece(p, i); }
  } else if (v[0] == 11) {
    // Words for a 4-bit product: 1 x, 2 numbers from one word to the next, 3 width, 4 weights to even them out with or 0, 5 eps, 6 where the evened ones stay or 0,
    // 7 integers, 8 fixes, 9 scales, 10 words
    const uint32_t n = U(3);
    double own[n];
    for (uint32_t i = from; i < to; i++) {
      const double *x = P(double, 1) + (size_t)i * (size_t)v[2];
      if (v[4] != 0) { double *y = v[6] != 0 ? P(double, 6) + (size_t)i * n : own; evened(x, P(double, 4), n, n, v[5], y); x = y; }
      ready(x, n, i, U(10), P(int16_t, 7), P(int64_t, 8), P(double, 9));
    }
  } else if (v[0] == 12) {
    // New words are written down (2 is 1), or heads look back for them, a few to a piece; 1 the nineteen numbers of both
    for (uint32_t i = from; i < to; i++) { if (U(2)) write_down(P(double, 1)); else look_back(P(double, 1), i); }
  } else if (v[0] == 13) {
    // Published rows times words: 1 words, 2 width, 3 rows, 4 how many rows, 5 out, 6 rows a piece
    const uint32_t n = U(2), rows = U(4), step = U(6), each = (rows + step - 1) / step;
    for (uint32_t i = from; i < to; i++) {
      const double *x = P(double, 1) + (size_t)(i / each) * n;
      double *y = P(double, 5) + (size_t)(i / each) * rows;
      uint32_t r = i % each * step;
      const uint32_t end = r + step < rows ? r + step : rows;
      for (; r + 4 <= end; r += 4) sums4(P(float, 3) + (size_t)r * n, n, x, 4, y + r);
      for (; r < end; r++) sums4(P(float, 3) + (size_t)r * n, n, x, 1, y + r);
    }
  } else if (v[0] == 14) {
    // The middle of an expert for a 4-bit product: 1 gate, 2 up, 3 width, 4 integers, 5 fixes, 6 scales, 7 words
    const uint32_t n = U(3);
    double h[n];
    for (uint32_t i = from; i < to; i++) {
      gated(P(double, 1) + (size_t)i * n, P(double, 2) + (size_t)i * n, n, h);
      ready(h, n, i, U(7), P(int16_t, 4), P(int64_t, 5), P(double, 6));
    }
  } else if (v[0] == 17) {
    // Seats' answers as they are once they have travelled as 16-bit integers (glm/hall.ts): 1 the answers, 2 width
    const uint32_t n = U(2);
    for (uint32_t i = from; i < to; i++) {
      double *y = P(double, 1) + (size_t)i * n, m = 0;
      for (uint32_t d = 0; d < n; d++) { y[d] = (float)y[d]; const double a = fabs(y[d]); m = a > m ? a : m; }
      const double s = (float)(m / 32767);
      for (uint32_t d = 0; d < n; d++) {
        const double a = y[d] / s, up = ceil(a), r = a < up - 0.5 ? up - 1 : up, w = r > 32767 ? 32767 : r < -32767 ? -32767 : r;
        y[d] = s > 0 && w == w ? (w + 0.0) * s : 0 * s;
      }
    }
  } else if (v[0] == 18) {
    // The middles of several experts, 1 the seven numbers of job 14 for each
    for (uint32_t i = from; i < to; i++) {
      const double *m = P(double, 1) + (size_t)i * 7;
      const uint32_t n = (uint32_t)m[2], t = (uint32_t)m[6];
      double h[n];
      for (uint32_t w = 0; w < t; w++) {
        gated((const double *)(uintptr_t)m[0] + (size_t)w * n, (const double *)(uintptr_t)m[1] + (size_t)w * n, n, h);
        ready(h, n, w, t, (int16_t *)(uintptr_t)m[3], (int64_t *)(uintptr_t)m[4], (double *)(uintptr_t)m[5]);
      }
    }
  } else if (v[0] == 16) {
    // Heads that keep tables take new words in (glm/delta.ts), 1 twenty numbers: 0-2 queries, keys and values before they are mixed, 3 how fast to forget, 4 how far a head
    // is open, 5 how much a word corrects, 6 the words before these, 7 the mixing weights of all three, 8 each head's pace, 9 and 10 bias and weights, 11 low, 12 eps,
    // 13 and 14 the tables, from and to, 15 the answers, 16 heads, 17 a table's rows and columns, 18 words mixed, 19 words
    for (uint32_t h = from; h < to; h++) table_of(P(double, 1), h);
  } else if (v[0] == 19) {
    for (uint32_t i = from; i < to; i++) worth(v, i);
  } else if (v[0] == 20) {
    for (uint32_t i = from; i < to; i++) gathered(v, i);
  } else if (v[0] == 15) {
    // A conversation's heads copied: 1 and 2 the first head's keys, to and from, 3 and 4 floats from one head to the next, 5 and 6 its values after its keys, 7 floats of keys, 8 of values
    for (uint32_t h = from; h < to; h++) {
      float *a = P(float, 1) + (size_t)h * (size_t)v[3];
      const float *b = P(float, 2) + (size_t)h * (size_t)v[4];
      memcpy(a, b, (size_t)v[7] * sizeof *a);
      memcpy(a + (size_t)v[5], b + (size_t)v[6], (size_t)v[8] * sizeof *a);
    }
  }
  return NULL;
}
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  const struct { const char *name; napi_callback f; } all_of[] = {{"at", where}, {"take", node_take}, {"matmul", node_matmul}, {"bytes", node_bytes}, {"rows8", node_rows8}, {"score", node_score}, {"mix", node_mix}, {"job", node_job}};
  napi_value v;
  for (int i = 0; i < 8; i++) { napi_create_function(env, all_of[i].name, (size_t)-1, all_of[i].f, NULL, &v); napi_set_named_property(env, exports, all_of[i].name, v); }
  napi_create_string_utf8(env, NAME, (size_t)-1, &v);
  napi_set_named_property(env, exports, "name", v);
  return exports;
}
