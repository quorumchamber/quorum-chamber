// How fast a seat machine gets through its experts' weights: they don't fit in any cache, so a call is mostly waiting for
// memory. The same sums five ways, in turns, on made-up weights of the live demo's size.
//   cc -O3 -march=native -std=gnu11 -ffp-contract=off -o /tmp/reach devtools/reach.c -lm && /tmp/reach [experts] [calls]
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
#include <sys/mman.h>
#include "../src/native.c"
int napi_get_cb_info(napi_env a, napi_callback_info b, size_t *c, napi_value *d, napi_value *e, void **f) { return 1; }
int napi_get_value_double(napi_env a, napi_value b, double *c) { return 1; }
int napi_create_double(napi_env a, double b, napi_value *c) { return 1; }
int napi_create_string_utf8(napi_env a, const char *b, size_t c, napi_value *d) { return 1; }
int napi_get_typedarray_info(napi_env a, napi_value b, int *c, size_t *d, void **e, napi_value *f, size_t *g) { return 1; }
int napi_create_function(napi_env a, const char *b, size_t c, napi_callback d, void *e, napi_value *f) { return 1; }
int napi_set_named_property(napi_env a, napi_value b, const char *c, napi_value d) { return 1; }
int napi_throw_error(napi_env a, const char *b, const char *c) { return 1; }

static double now(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return t.tv_sec * 1e3 + t.tv_nsec / 1e6; }

// R rows with one vector, side by side: as many places in memory are read at once.
#define SIDE(NAME, R, AHEAD) static void NAME(const int8_t *w, uint32_t rows, uint32_t cols, const int16_t *x, int32_t *out) { \
  for (uint32_t r = 0; r < rows; r += R) { \
    const int8_t *p = w + (size_t)r * cols; \
    VEC a[R]; \
    for (int i = 0; i < R; i++) a[i] = NONE; \
    for (uint32_t c = 0; c < cols; c += WIDE) { \
      _Pragma("GCC unroll 8") \
      for (int i = 0; i < R; i++) { \
        if (AHEAD && c % 64 == 0) __builtin_prefetch(p + (size_t)i * cols + c + AHEAD); \
        a[i] = ADDTO(a[i], LOADW(p + (size_t)i * cols + c), x + c); \
      } \
    } \
    for (int i = 0; i < R; i++) out[r + i] = SUM(a[i]); \
  } }
SIDE(one_ahead, 1, 1024)
SIDE(four, 4, 0)
SIDE(four_ahead, 4, 8192)
SIDE(eight, 8, 0)
SIDE(eight_ahead, 8, 16384)
static void plain(const int8_t *w, uint32_t rows, uint32_t cols, const int16_t *x, int32_t *out) { rows8(w, rows, cols, x, 1, out, 0, rows); }

int main(int argc, char **argv) {
  const size_t experts = argc > 1 ? atoi(argv[1]) : 171, calls = argc > 2 ? atoi(argv[2]) : 400, H = 2048, I = 1024, each = 3 * H * I, all = experts * each, two = 2 << 20;
  const struct { const char *name; void (*f)(const int8_t *, uint32_t, uint32_t, const int16_t *, int32_t *); } ways[] = {{"now", plain}, {"now, ahead", one_ahead}, {"four", four}, {"four, ahead", four_ahead}, {"eight", eight}, {"eight, ahead", eight_ahead}};
  const int W = 6;
  int8_t *mem[2];
  for (int big = 0; big < 2; big++) {
    int8_t *m = mmap(NULL, all + two, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    m = (int8_t *)(((uintptr_t)m + two - 1) & ~(uintptr_t)(two - 1));
#ifdef MADV_HUGEPAGE
    printf("%s pages: %d\n", big ? "big" : "small", madvise(m, all, big ? MADV_HUGEPAGE : MADV_NOHUGEPAGE));
#endif
    uint64_t s = 88172645463325252ull;
    double t = now();
    for (size_t i = 0; i < all / 8; i++) { s ^= s << 13; s ^= s >> 7; s ^= s << 17; ((uint64_t *)m)[i] = s | 1; }
    printf("  written in %.0f ms\n", now() - t);
    mem[big] = m;
  }
  int16_t x[2048];
  for (int i = 0; i < 2048; i++) x[i] = (int16_t)((i * 7919) % 4095 - 2047);
  static int32_t out[2][2048], want[2048];
  double took[2][6] = {{0}};
  size_t n = 0;
  for (int round = 0; round < 6; round++) for (int big = 0; big < 2; big++) for (int k = 0; k < W; k++) {
    const double t = now();
    for (size_t c = 0; c < calls; c++) {
      const int8_t *e = mem[big] + ((c * 101 + round * 37 + k * 13) % experts) * each;
      ways[k].f(e, I, H, x, out[0]);
      ways[k].f(e + H * I, I, H, x, out[0] + 1024);
      ways[k].f(e + 2 * H * I, H, I, x, out[1]);
    }
    if (round) took[big][k] += now() - t; else n = 5 * calls;
  }
  for (int k = 0; k < W; k++) { ways[k].f(mem[1], I, H, x, out[0]); if (!k) memcpy(want, out[0], sizeof want); else if (memcmp(want, out[0], I * 4)) { printf("%s adds up differently\n", ways[k].name); return 1; } }
  printf("%s, %zu experts of %.1f MB, ms a call\n%-14s %8s %8s\n", NAME, experts, each / 1e6, "", "small", "big");
  for (int k = 0; k < W; k++) printf("%-14s %8.3f %8.3f\n", ways[k].name, took[0][k] / n, took[1][k] / n);
  return 0;
}
