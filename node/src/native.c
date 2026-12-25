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
#include <stddef.h>
#include <stdint.h>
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
static void take(int16_t *x, uint32_t t, uint32_t cols, int64_t *fix) {
  static const int from[4] = {0, 32, 16, 48};
  uint32_t blocks = cols / 64;
  for (uint32_t b = 0; b < blocks; b++) for (uint32_t k = t; k < 8; k++) fix[b * 8 + k] = 0;
  for (uint32_t k = 0; k < t; k++) for (uint32_t b = 0; b < blocks; b++) {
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
#else
#define VEC int32x4_t
#define WIDE 8
#define NONE vdupq_n_s32(0)
#define LOADW(p) vmovl_s8(vld1_s8(p))
#define ADDTO(a, w, p) vmlal_high_s16(vmlal_s16(a, vget_low_s16(w), vld1_s16(p)), w, vld1q_s16(p))
#define PLUS vaddq_s32
#define SUM vaddvq_s32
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
      for (int k = 0; k < T; k++) a[k][u] = ADDTO(a[k][u], v, x + k * cols + c + u * WIDE);
    }
  }
  for (int k = 0; k < T; k++) {
    int32_t s = SUM(PLUS(PLUS(a[k][0], a[k][1]), PLUS(a[k][2], a[k][3])));
    for (size_t i = c; i < cols; i++) s += w[i] * x[k * cols + i];
    sums[k] = s;
  }
}
static void rows8(const int8_t *w, uint32_t rows, uint32_t cols, const int16_t *x, uint32_t t, int32_t *out, uint32_t r0, uint32_t r1) {
  for (uint32_t r = r0; r < r1; r++) for (uint32_t k = 0; k < t; k += 4) {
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
  napi_value a[12];
  size_t n = 12;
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
__attribute__((visibility("default"))) napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  const struct { const char *name; napi_callback f; } all_of[] = {{"at", where}, {"take", node_take}, {"matmul", node_matmul}, {"rows8", node_rows8}, {"score", node_score}, {"mix", node_mix}};
  napi_value v;
  for (int i = 0; i < 6; i++) { napi_create_function(env, all_of[i].name, (size_t)-1, all_of[i].f, NULL, &v); napi_set_named_property(env, exports, all_of[i].name, v); }
  napi_create_string_utf8(env, NAME, (size_t)-1, &v);
  napi_set_named_property(env, exports, "name", v);
  return exports;
}
