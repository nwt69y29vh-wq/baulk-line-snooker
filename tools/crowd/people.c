/*
 * people.c: sculpts and photographs the audience.
 *
 * Each spectator is a signed distance field: a skeleton with muscle, cloth,
 * hair and a face blended over it. It is ray-marched with soft shadows and
 * ambient occlusion, much too slowly for a game, so the game ships the result
 * as one picture sheet (see sheet.py). Metres; +y up, +z toward the viewer.
 *
 * Written per pixel, as raw floats:
 *   r g b   colour under the light that spills from the table, alpha in `a`
 *   left, right   the same person lit only from behind, from either side
 *   cloth   how much of the pixel is clothing that the game may tint
 *
 * Build and run: see sheet.py.
 */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { float x, y, z; } v3;
static inline v3 V(float x, float y, float z) { v3 r = {x, y, z}; return r; }
static inline v3 add(v3 a, v3 b) { return V(a.x + b.x, a.y + b.y, a.z + b.z); }
static inline v3 sub(v3 a, v3 b) { return V(a.x - b.x, a.y - b.y, a.z - b.z); }
static inline v3 mul(v3 a, float k) { return V(a.x * k, a.y * k, a.z * k); }
static inline v3 had(v3 a, v3 b) { return V(a.x * b.x, a.y * b.y, a.z * b.z); }
static inline float dot(v3 a, v3 b) { return a.x * b.x + a.y * b.y + a.z * b.z; }
static inline float len(v3 a) { return sqrtf(dot(a, a)); }
static inline v3 nrm(v3 a) { return mul(a, 1.f / (len(a) + 1e-9f)); }
static inline v3 cross(v3 a, v3 b) { return V(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x); }
static inline v3 lerp(v3 a, v3 b, float k) { return add(a, mul(sub(b, a), k)); }
static inline float clampf(float x, float a, float b) { return x < a ? a : x > b ? b : x; }
static inline float minf(float a, float b) { return a < b ? a : b; }
static inline float maxf(float a, float b) { return a > b ? a : b; }
static inline float sstep(float a, float b, float x) { float t = clampf((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
static inline float mixf(float a, float b, float k) { return a + (b - a) * k; }
static inline v3 rotY(v3 p, float a) { float c = cosf(a), s = sinf(a); return V(c * p.x + s * p.z, p.y, -s * p.x + c * p.z); }
static inline v3 rotX(v3 p, float a) { float c = cosf(a), s = sinf(a); return V(p.x, c * p.y - s * p.z, s * p.y + c * p.z); }
static inline v3 rotZ(v3 p, float a) { float c = cosf(a), s = sinf(a); return V(c * p.x - s * p.y, s * p.x + c * p.y, p.z); }

/* ---------------------------------------------------------------- noise */

static inline float hash3(int x, int y, int z) {
  unsigned h = (unsigned)x * 374761393u + (unsigned)y * 668265263u + (unsigned)z * 2147483647u;
  h = (h ^ (h >> 13)) * 1274126177u;
  return ((h ^ (h >> 16)) & 0xffffff) / 16777215.f;
}
static float noise(v3 p) {
  int ix = (int)floorf(p.x), iy = (int)floorf(p.y), iz = (int)floorf(p.z);
  float fx = p.x - ix, fy = p.y - iy, fz = p.z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
#define H(a, b, c) hash3(ix + a, iy + b, iz + c)
  float x00 = mixf(H(0, 0, 0), H(1, 0, 0), fx), x10 = mixf(H(0, 1, 0), H(1, 1, 0), fx);
  float x01 = mixf(H(0, 0, 1), H(1, 0, 1), fx), x11 = mixf(H(0, 1, 1), H(1, 1, 1), fx);
#undef H
  return mixf(mixf(x00, x10, fy), mixf(x01, x11, fy), fz);
}
static float fbm(v3 p) { return noise(p) * .55f + noise(add(mul(p, 2.1f), V(5, 3, 1))) * .3f + noise(add(mul(p, 4.3f), V(1, 7, 4))) * .15f; }

/* ---------------------------------------------------------------- shapes */

static inline float smin(float a, float b, float k) { float h = maxf(k - fabsf(a - b), 0) / k; return minf(a, b) - h * h * k * .25f; }
static inline float smax(float a, float b, float k) { return -smin(-a, -b, k); }
static inline float sph(v3 p, v3 c, float r) { return len(sub(p, c)) - r; }
static inline float ell(v3 p, v3 c, v3 r) {
  p = sub(p, c);
  float k0 = len(V(p.x / r.x, p.y / r.y, p.z / r.z)), k1 = len(V(p.x / (r.x * r.x), p.y / (r.y * r.y), p.z / (r.z * r.z)));
  return k1 < 1e-5f ? -minf(r.x, minf(r.y, r.z)) : k0 * (k0 - 1) / k1;
}
static inline float cap(v3 p, v3 a, v3 b, float ra, float rb) {
  v3 pa = sub(p, a), ba = sub(b, a);
  float h = clampf(dot(pa, ba) / dot(ba, ba), 0, 1);
  return len(sub(pa, mul(ba, h))) - mixf(ra, rb, h);
}
static inline float box(v3 p, v3 b, float r) {
  v3 q = V(fabsf(p.x) - b.x + r, fabsf(p.y) - b.y + r, fabsf(p.z) - b.z + r);
  return len(V(maxf(q.x, 0), maxf(q.y, 0), maxf(q.z, 0))) + minf(maxf(q.x, maxf(q.y, q.z)), 0) - r;
}

/* ---------------------------------------------------------------- people */

enum { TEE, SHIRT, JUMPER, SUIT, HOODIE, BLOUSE, POLO, CARDIGAN, GILET };
enum { SHORT, SIDE, QUIFF, CURLY, LONG, BOB, PONY, BUN, AFRO, RECEDE, BALD, BUZZ, WAVY, CAPHAT };
enum { LAP, FOLD, CHIN, CLASP, CUP, KNEE };
enum { REST, TURNED, APART, TOGETHER, GASP, POSES };
enum { SKIN, HAIR, TOP, UNDER, TIE, LEGS, EYE, LIP, TEETH, FRAME, CUPM, BROW, HAT, NMAT };

typedef struct {
  unsigned cSkin, cHair, cTop, cUnder, cTie, cLegs; /* as written in cast.h */
  v3 skin, hair, top, under, tie, legs;             /* the same, as light */
  int tint; /* the game may dye the top */
  int wear, style, sit, woman, beard, glasses, pattern, older, gasp;
  float build, belly, face, tall, lean, yaw, turn, nod, tilt, smile;
} Who;

#define HEAD 1.07f /* a touch over life size reads better from a distance */

typedef struct { v3 wrist, dir, palm; float curl; } Hand;
typedef struct {
  const Who *w;
  int pose;
  v3 sh[2], el[2];
  Hand ha[2];
  float yaw, turn, nod, tilt, lean, smile, open;
  v3 neck;
  float bound; /* radius of the head's bounding sphere */
  int cup;
  float id; /* sets one person's creases apart from the next */
} Rig;

static const Who *CAST_; /* the first of them */

static void rigUp(Rig *r, const Who *w, int pose) {
  memset(r, 0, sizeof *r);
  r->w = w;
  r->pose = pose;
  r->id = (float)(w - CAST_) * 1.7f;
  float b = w->build;
  r->yaw = w->yaw; r->turn = w->turn; r->nod = w->nod; r->tilt = w->tilt; r->lean = w->lean;
  r->smile = w->smile;
  r->neck = V(0, 1.018f, -.026f);
  for (int i = 0; i < 2; i++) {
    float s = i ? -1 : 1;
    r->sh[i] = V(s * .163f * b, .962f, -.022f);
    r->el[i] = V(s * .238f * b, .70f, .075f);
    r->ha[i].wrist = V(s * .105f, .612f, .285f);
    r->ha[i].dir = nrm(V(-s * .35f, -.12f, 1));
    r->ha[i].palm = nrm(V(-s * .1f, -1, -.1f));
    r->ha[i].curl = .5f;
  }
  int sit = w->sit;
  if (pose == REST || pose == TURNED) {
    if (sit == FOLD) {
      r->el[0] = V(.232f * b, .722f, .105f); r->el[1] = V(-.232f * b, .715f, .1f);
      r->ha[0].wrist = V(-.075f * b, .80f, .178f); r->ha[0].dir = nrm(V(-1, .22f, -.28f)); r->ha[0].palm = V(0, 0, -1);
      r->ha[1].wrist = V(.07f * b, .758f, .205f); r->ha[1].dir = nrm(V(1, .15f, -.5f)); r->ha[1].palm = V(0, 0, -1);
    } else if (sit == CHIN) {
      r->el[0] = V(.13f, .715f, .23f);
      r->ha[0].wrist = V(.062f, .968f, .15f); r->ha[0].dir = nrm(V(-.34f, 1, -.12f)); r->ha[0].palm = nrm(V(-.4f, 0, -1)); r->ha[0].curl = 1.1f;
      r->el[1] = V(-.228f * b, .712f, .11f);
      r->ha[1].wrist = V(.06f, .70f, .235f); r->ha[1].dir = nrm(V(1, .1f, 0)); r->ha[1].palm = V(0, -1, 0);
      r->nod += .06f;
    } else if (sit == CLASP) {
      r->lean += .17f;
      for (int i = 0; i < 2; i++) {
        float s = i ? -1 : 1;
        r->el[i] = V(s * .2f * b, .69f, .15f);
        r->ha[i].wrist = V(s * .058f, .62f + s * .008f, .365f);
        r->ha[i].dir = nrm(V(-s * .75f, -.05f, .55f)); r->ha[i].palm = nrm(V(-s * .4f, -.6f, -.4f)); r->ha[i].curl = 1.3f;
      }
      r->nod -= .12f;
    } else if (sit == CUP) {
      r->cup = 1;
      r->el[0] = V(.236f * b, .715f, .11f);
      r->ha[0].wrist = V(.125f, .80f, .275f); r->ha[0].dir = nrm(V(-.75f, .2f, .6f)); r->ha[0].palm = nrm(V(-.6f, 0, -.75f)); r->ha[0].curl = 1.35f;
    } else if (sit == KNEE) {
      r->ha[0].wrist = V(.13f, .635f, .33f); r->el[0] = V(.25f * b, .72f, .1f);
      r->ha[1].wrist = V(-.02f, .60f, .27f); r->ha[1].dir = nrm(V(.8f, -.1f, .6f));
    }
    if (pose == TURNED) { r->yaw += .72f; r->turn = r->turn * .4f + .1f; }
  } else if (pose == APART || pose == TOGETHER) {
    float gap = pose == APART ? .112f : .024f;
    for (int i = 0; i < 2; i++) {
      float s = i ? -1 : 1;
      r->el[i] = V(s * (pose == APART ? .25f : .232f) * b, .735f, .1f);
      r->ha[i].wrist = V(s * (gap + .012f), .862f + (i ? .012f : 0), .245f);
      r->ha[i].dir = nrm(V(-s * (pose == APART ? .05f : .12f), 1, .42f)); r->ha[i].palm = nrm(V(-s, -.02f, .1f)); r->ha[i].curl = .12f;
    }
    r->smile = maxf(w->smile, .55f) + .3f;
    r->open = w->smile > .4f ? 1 : 0;
    r->nod -= .03f;
  } else { /* GASP */
    r->smile = -.3f; r->open = .8f;
    if (w->gasp == 0) {
      for (int i = 0; i < 2; i++) {
        float s = i ? -1 : 1;
        r->el[i] = V(s * .285f * b, 1.03f, .105f);
        r->ha[i].wrist = V(s * .135f, 1.23f, .045f); r->ha[i].dir = nrm(V(-s * .75f, .75f, -.1f)); r->ha[i].palm = nrm(V(-s * .6f, -.55f, -.3f)); r->ha[i].curl = .35f;
      }
    } else if (w->gasp == 1) {
      r->el[0] = V(.17f, .745f, .2f);
      r->ha[0].wrist = V(.075f, 1.015f, .165f); r->ha[0].dir = nrm(V(-.75f, 1, -.1f)); r->ha[0].palm = nrm(V(-.2f, 0, -1)); r->ha[0].curl = .3f;
    } else { r->open = .3f; r->nod += .28f; r->lean += .06f; }
  }
}

/* The head, in its own space: origin mid-head. Fills the nearest part. */
static void headMap(const Rig *r, v3 q, float *skin, float *D) {
  const Who *w = r->w;
  float fw = w->face;
  v3 a = V(fabsf(q.x), q.y, q.z);
  float d = ell(q, V(0, .036f, -.012f), V(.0755f, .086f, .094f));
  d = smin(d, ell(q, V(0, -.028f, .018f), V(.0605f * fw, .083f, .0685f)), .035f);
  d = smin(d, ell(q, V(0, -.078f, .026f), V((w->woman ? .04f : .0475f) * fw, .032f, .048f)), .035f);
  d = smin(d, sph(q, V(0, -.1f, .059f), w->woman ? .0145f : .018f), .028f);
  d = smin(d, ell(a, V(.037f, -.026f, .05f), V(.023f, .021f, .023f)), .024f);
  d = smin(d, cap(a, V(.013f, .023f, .0755f), V(.043f, .0265f, .057f), .0085f, .0075f), .016f);
  d = smax(d, -sph(a, V(.031f, .004f, .0915f), .0172f), .014f);
  /* nose */
  d = smin(d, cap(q, V(0, .012f, .078f), V(0, -.026f, .0985f), .0065f, .0098f), .012f);
  d = smin(d, ell(a, V(.0098f, -.0305f, .087f), V(.0072f, .0066f, .0095f)), .006f);
  /* mouth mound, ears */
  d = smin(d, ell(q, V(0, -.058f, .066f), V(.027f, .02f, .019f)), .014f);
  float ear = ell(rotZ(V(a.x - .0775f, a.y + .002f, a.z + .012f), .14f), V(0, 0, 0), V(.0085f, .029f, .018f));
  ear = smax(ear, -ell(a, V(.0865f, .002f, -.006f), V(.007f, .018f, .01f)), .005f);
  d = smin(d, ear, .008f);
  if (w->older) d = smin(d, ell(a, V(.036f, -.066f, .042f), V(.018f, .017f, .018f)), .018f);
  /* lids */
  float ball = sph(a, V(.031f, .0045f, .0655f), .0128f);
  /* open between two heights */
  float lid = maxf(sph(a, V(.031f, .0045f, .0655f), .0139f), minf(a.y + .0025f - maxf(r->smile, 0) * .0015f, .0082f - a.y));
  d = smin(d, lid, .003f);
  *skin = minf(*skin, d);
  D[EYE] = minf(D[EYE], ball);

  float sm = clampf(r->smile, -.4f, 1.f);
  float mw = .0225f + sm * .006f;
  float cy = -.0615f + sm * .22f * a.x - (sm < 0 ? 0 : sm * .002f);
  float gape = r->open * .0065f;
  float up = ell(q, V(0, cy + .0042f + gape * .4f, .0805f), V(mw, .0042f, .0085f));
  float lo = ell(q, V(0, cy - .0045f - gape, .0785f), V(mw * .9f, .0056f, .0095f));
  D[LIP] = minf(D[LIP], minf(up, lo));
  if (gape > .001f) {
    float hole = ell(q, V(0, cy - gape * .3f, .0815f), V(mw * .82f, gape * .95f, .008f));
    D[sm > .3f ? TEETH : FRAME] = minf(D[sm > .3f ? TEETH : FRAME], hole);
  }
  float br = cap(a, V(.0155f, .0225f, .0815f), V(.0445f, .0262f, .0625f), .0032f, .0024f);
  D[BROW] = minf(D[BROW], br - (w->woman ? 0 : .0008f));

  /* hair */
  float strand = noise(V(q.x * 130, q.y * 34, q.z * 130)) - .5f;
  float clump = noise(add(mul(q, 46), V(w->turn * 90, 3, 1))) - .5f;
  float h = 9;
  int st = w->style;
  float t = .011f, up2 = 0;
  v3 win = V(.0655f, .088f, .07f), wc = V(0, -.036f, .078f);
  if (st == BUZZ) t = .0028f;
  if (st == CURLY || st == WAVY) t = .021f;
  if (st == AFRO) t = .05f;
  if (st == PONY || st == BUN) t = .0065f;
  if (st == RECEDE) { t = .0062f; wc.y = -.008f; win.y = .098f; }
  if (st == LONG || st == BOB) { t = .0145f; }
  if (st != BALD && st != CAPHAT) {
    h = ell(q, V(0, .038f + t * .25f, -.014f), V(.0755f + t * .8f, .086f + t, .094f + t));
    if (st == SIDE) h = smin(h, ell(rotZ(q, -.22f), V(.012f, .108f, .028f), V(.064f, .025f, .062f)), .02f);
    if (st == QUIFF) h = smin(h, ell(q, V(.004f, .118f, .042f), V(.054f, .029f, .048f)), .024f);
    if (st == SHORT) h = smin(h, ell(q, V(0, .112f, .03f), V(.056f, .016f, .056f)), .02f);
    /* a window for the face, then down behind the ears */
    float open = ell(q, wc, win);
    h = smax(h, -open, .012f);
    float hem = st == LONG || st == BOB ? -9 : -.052f - (q.z < -.02f ? .03f : 0);
    if (hem > -1) h = smax(h, hem - q.y, .012f);
    if (st != LONG && st != BOB && st != AFRO && st != CURLY && st != WAVY)
      h = smax(h, -ell(a, V(.082f, -.012f, .002f), V(.02f, .036f, .028f)), .008f);
    if (st == LONG || st == BOB) {
      float dn = st == LONG ? .175f : .085f;
      float fall = ell(q, V(0, -.035f - dn * .3f, -.03f), V(.094f, .06f + dn, .076f));
      fall = smax(fall, -ell(q, V(0, -.09f, .075f), V(.058f, .19f, .083f)), .012f);
      h = smin(h, fall, .02f);
      if (st == BOB) h = smax(h, -.108f - q.y, .014f);
      if (w->sit != FOLD) h = smin(h, smax(ell(rotZ(q, .35f), V(-.018f, .1f, .032f), V(.06f, .02f, .056f)), -open, .01f), .016f);
    }
    if (st == BUN) h = smin(h, sph(q, V(0, .125f, -.052f), .034f), .008f);
    if (st == PONY) h = smin(h, cap(q, V(.03f, .06f, -.115f), V(.062f, -.115f, -.095f), .026f, .012f), .012f);
    float amp = st == BUZZ ? .0008f : st == AFRO || st == CURLY ? .016f : st == WAVY ? .012f : .0055f;
    if (h < .03f) h -= clump * amp + strand * (st == AFRO || st == CURLY ? .004f : .0036f);
  } else if (st == BALD) {
    h = ell(q, V(0, .02f, -.022f), V(.0785f, .07f, .0885f));
    h = smax(h, q.y - .036f, .01f); h = smax(h, q.z + .012f, .008f); h = smax(h, -.058f - q.y, .01f);
    h -= strand * .003f;
  }
  if (st == CAPHAT) {
    float hat = ell(q, V(0, .054f, -.006f), V(.086f, .064f, .104f));
    hat = smax(hat, .044f - q.y, .008f);
    hat = smin(hat, ell(rotX(q, -.16f), V(0, .058f, .1f), V(.062f, .008f, .05f)), .008f);
    D[HAT] = minf(D[HAT], hat);
    h = ell(q, V(0, .02f, -.02f), V(.08f, .07f, .092f)); h = smax(h, q.z - .01f, .01f); h = smax(h, -.052f - q.y, .01f); h -= strand * .003f;
  }
  if (w->beard) {
    float g = w->beard == 1 ? .0022f : .0085f;
    float b = d - g - (strand * .003f + clump * .003f) * (w->beard == 1 ? .4f : 1);
    float reg = ell(q, V(0, -.09f, .036f), V(.078f, .058f, .074f));
    reg = smin(reg, ell(a, V(.066f, -.03f, .006f), V(.014f, .045f, .018f)), .01f);
    b = smax(b, reg, .008f);
    b = smax(b, -ell(q, V(0, cy - .001f, .09f), V(mw + .001f, .0092f, .03f)), .003f);
    h = minf(h, b);
  }
  D[HAIR] = minf(D[HAIR], h);

  if (w->glasses) {
    v3 e = V(a.x - .0325f, a.y - .003f, a.z - (.0915f - a.x * a.x * 3.5f));
    float ry = w->glasses == 1 ? .0165f : .0195f, rx = w->glasses == 1 ? .0225f : .0205f;
    float o = powf(powf(fabsf(e.x) / rx, 3) + powf(fabsf(e.y) / ry, 3), 1.f / 3) - 1;
    float ring = len(V(o * ry, e.z, 0)) - (w->glasses == 1 ? .0021f : .0013f);
    ring = minf(ring, cap(a, V(0, .0075f, .0935f), V(.0115f, .0055f, .0915f), .0014f, .0014f));
    ring = minf(ring, cap(a, V(.0545f, .008f, .081f), V(.0785f, .01f, -.012f), .0017f, .0015f));
    D[FRAME] = minf(D[FRAME], ring);
  }
}

static float handMap(const Hand *h, v3 p, float s) {
  if (len(sub(p, h->wrist)) > .34f) return len(sub(p, h->wrist)) - .2f;
  v3 n = nrm(sub(h->palm, mul(h->dir, dot(h->palm, h->dir)))), side = cross(h->dir, n);
  v3 l = sub(p, h->wrist);
  l = V(dot(l, side) * s, dot(l, h->dir), dot(l, n));
  float d = ell(l, V(0, .046f, 0), V(.037f, .05f, .0165f));
  for (int f = 0; f < 4; f++) {
    float x = (f - 1.5f) * .0185f, L = f == 0 ? .034f : f == 3 ? .037f : .042f;
    float c = h->curl * (.8f + .1f * f);
    v3 a = V(x, .082f - fabsf(f - 1.4f) * .004f, 0);
    v3 b = add(a, mul(V(x * .12f, cosf(c * .7f), sinf(c * .7f)), L));
    v3 e = add(b, mul(V(0, cosf(c * 1.7f), sinf(c * 1.7f)), L * .85f));
    float g = minf(cap(l, a, b, .0098f, .0087f), cap(l, b, e, .0087f, .0074f));
    d = smin(d, g, .007f);
  }
  float th = minf(cap(l, V(.024f, .022f, .008f), V(.052f, .052f, .022f), .0135f, .0108f), cap(l, V(.052f, .052f, .022f), V(.056f, .084f, .026f), .0108f, .0082f));
  return smin(d, th, .012f);
}

static float folds(v3 p, float amp, float who) {
  p.y += who;
  v3 q = V(p.x * 11 + p.y * 5, p.y * 8 - fabsf(p.x + who * .02f) * 7, p.z * 11);
  float n = fbm(add(q, mul(V(noise(mul(p, 9)), noise(add(mul(p, 9), V(3, 1, 8))), 0), 2.2f)));
  float ridge = 1 - fabsf(2 * n - 1);
  return (ridge * ridge - .45f) * amp;
}

/* Everything. D gets the distance to each material. */
static void bodyMap(const Rig *r, v3 p, float *D) {
  const Who *w = r->w;
  for (int i = 0; i < NMAT; i++) D[i] = 9;
  p = rotY(p, -r->yaw);
  /* legs stay put; the rest leans from the hips */
  v3 a = V(fabsf(p.x), p.y, p.z);
  float leg = smin(cap(a, V(.092f, .475f, -.02f), V(.128f, .505f, .43f), .084f, .064f), cap(a, V(.128f, .5f, .43f), V(.125f, .1f, .4f), .062f, .05f), .03f);
  D[LEGS] = smin(leg, ell(p, V(0, .47f, -.04f), V(.165f, .095f, .12f)), .04f);
  if (D[LEGS] < .02f) D[LEGS] -= folds(p, .004f, r->id);
  p.y -= .45f; p = rotX(p, -r->lean); p.y += .45f;
  a = V(fabsf(p.x), p.y, p.z);
  float b = w->build;

  float t = ell(p, V(0, .815f, -.028f), V(.148f * b, .2f, .102f));
  t = smin(t, ell(p, V(0, .62f, -.012f + w->belly * .05f), V((.142f + w->belly * .03f) * b, .16f, .102f + w->belly * .07f)), .07f);
  t = smin(t, cap(a, V(.02f, .975f, -.036f), V(.158f * b, .962f, -.024f), .054f, .052f), .05f);
  t = smin(t, cap(a, V(.03f, 1.04f, -.04f), V(.12f * b, .992f, -.032f), .034f, .036f), .04f);
  if (w->woman) t = smin(t, ell(a, V(.06f, .845f, .054f), V(.056f, .058f, .044f)), .05f);
  else t = smin(t, ell(a, V(.062f, .9f, .032f), V(.075f, .05f, .036f)), .07f);
  float sleeve = 9, bare = 9;
  int shortS = w->wear == TEE || w->wear == POLO || w->wear == BLOUSE;
  for (int i = 0; i < 2; i++) {
    const Hand *h = &r->ha[i];
    float s = i ? -1 : 1;
    v3 cuff = lerp(r->el[i], h->wrist, .93f);
    float upr = cap(p, r->sh[i], r->el[i], .053f * (.75f + .25f * b), .044f);
    float thick = w->wear == HOODIE || w->wear == SUIT || w->wear == JUMPER || w->wear == CARDIGAN ? .004f : 0;
    if (shortS) {
      v3 mid = lerp(r->sh[i], r->el[i], .62f);
      sleeve = minf(sleeve, cap(p, r->sh[i], mid, .056f, .053f));
      bare = minf(bare, minf(cap(p, r->sh[i], r->el[i], .043f, .038f), cap(p, r->el[i], h->wrist, .039f, .025f)));
    } else {
      float fore = cap(p, r->el[i], cuff, .043f + thick, .033f + thick);
      sleeve = minf(sleeve, smin(upr - thick, fore, .018f));
      if (w->wear == SUIT) D[UNDER] = minf(D[UNDER], cap(p, cuff, lerp(r->el[i], h->wrist, .985f), .0315f, .0315f));
      bare = minf(bare, cap(p, cuff, h->wrist, .026f, .0255f));
    }
    bare = smin(bare, handMap(h, p, s), .012f);
  }
  t = smin(t, sleeve, .022f);
  float t0 = t;
  float amp = w->wear == SUIT ? .005f : w->wear == HOODIE ? .0095f : w->wear == TEE || w->wear == BLOUSE ? .0065f : .0075f;
  if (t < .03f) t -= folds(p, amp, r->id);

  /* necklines */
  float front = sstep(-.02f, .05f, p.z);
  v3 n = sub(p, r->neck);
  float ring = len(V(n.x, n.z - .012f, 0));
  if (w->wear == SUIT || w->wear == CARDIGAN || w->wear == GILET) {
    /* an open front: a deep V with the shirt inside it */
    float vee = (a.x * (w->wear == SUIT ? 1.55f : 2.1f)) - (p.y - (w->wear == SUIT ? .80f : .74f)) * .42f;
    D[UNDER] = minf(D[UNDER], t + .0055f);
    float coat = t;
    float lap = fabsf(vee - .012f) - .018f;
    if (w->wear == SUIT && p.y > .79f) coat -= .006f * sstep(.012f, -.004f, lap) * front;
    t = smax(coat, minf(-vee * .45f, p.z - .015f), .004f);
    if (w->wear == GILET) { t = smax(t, a.x - .165f * b, .01f); D[UNDER] = minf(D[UNDER], sleeve - folds(p, .006f, r->id)); }
    /* shirt collar */
    float col = maxf(fabsf(ring - (.0535f + (n.y + .02f) * -.14f)) - .0035f, fabsf(n.y - .008f + n.z * .42f) - .017f);
    col = maxf(col, -(a.x * 1.1f - .021f - n.y * .5f + (n.z < .02f ? 1 : 0)) * .7f);
    D[UNDER] = minf(D[UNDER], col);
    if (w->wear == SUIT && w->pattern != 3) {
      float tie = maxf(a.x - .0125f - (.98f - p.y) * .045f, maxf(p.y - 1.0f, .74f - p.y));
      tie = maxf(tie, vee + .004f);
      tie = maxf(tie, fabsf(D[UNDER] - .003f) - .0045f); tie = maxf(tie, .02f - p.z);
      D[TIE] = minf(D[TIE], minf(tie, ell(p, V(0, .985f, .0575f), V(.0145f, .0135f, .012f))));
    }
  } else if (w->wear == SHIRT || w->wear == POLO) {
    float col = maxf(fabsf(ring - (.0555f + (n.y + .02f) * -.2f)) - .004f, fabsf(n.y - .006f + n.z * .5f) - .019f);
    col = maxf(col, -(a.x * 1.1f - .014f - n.y * .55f + (n.z < .02f ? 1 : 0)) * .7f);
    t = smin(t, col, .004f);
    float gap = maxf(a.x * 2.4f - (p.y - .945f) * .5f, .02f - p.z);
    t = smax(t, -gap * .5f, .003f);
    if (p.z > 0) t -= .0022f * sstep(.0135f, .0115f, a.x); /* placket */
  } else if (w->wear == HOODIE) {
    v3 k = rotX(sub(n, V(0, -.012f, -.012f)), .42f);
    float hood = len(V(len(V(k.x, k.z, 0)) - .074f, k.y * .8f, 0)) - .027f;
    t = smin(t, hood - folds(p, .006f, r->id), .015f);
    for (int s = -1; s <= 1; s += 2) t = minf(t, cap(p, V(s * .03f, .972f, .083f), V(s * .036f, .86f, .104f), .0028f, .0028f));
  } else if (w->wear == BLOUSE) {
    float vee = maxf(a.x * 1.15f - (p.y - .905f) * .8f, .0f - p.z);
    t = smax(t, -vee * .6f, .004f);
  } else {
    float rim = len(V(ring - .058f, (n.y + .012f + n.z * .3f) * .8f, 0)) - (w->wear == JUMPER ? .0085f : .005f);
    t = smin(t, rim, .006f);
  }
  t = smax(t, -(maxf(ring - .05f, -(n.y + .035f + n.z * .28f))), .006f);
  D[TOP] = t;

  /* neck, then the head on its own pivot */
  float skin = cap(p, V(0, .965f, -.034f), V(0, 1.115f, -.014f), w->woman ? .042f : .05f, w->woman ? .0385f : .0465f);
  skin = smin(skin, cap(a, V(.014f, .98f, .024f), V(.046f, 1.095f, -.028f), .008f, .01f), .018f);
  skin = smin(skin, ell(p, V(0, .955f, -.012f), V(.085f, .05f, .055f)), .025f);
  /* the chest, seen only where the clothes are open */
  if (w->wear == BLOUSE || w->wear == SHIRT || w->wear == POLO) skin = minf(skin, maxf(t0 + .007f, maxf(a.x - .05f, .9f - p.y)));
  skin = minf(skin, bare);
  v3 q = sub(p, V(0, 1.09f, -.02f));
  q = rotX(rotZ(rotY(q, -r->turn), -r->tilt), -r->nod);
  q = mul(sub(q, V(0, .105f, .022f)), 1 / HEAD);
  float reach = len(sub(q, V(0, -.02f, 0)));
  if (reach > .34f) skin = minf(skin, reach - .26f);
  else {
    float face = 9;
    float E[NMAT];
    for (int i = 0; i < NMAT; i++) E[i] = 9;
    headMap(r, q, &face, E);
    for (int i = 0; i < NMAT; i++) D[i] = minf(D[i], E[i] * HEAD);
    skin = smin(skin, face * HEAD, .016f);
  }
  D[SKIN] = minf(D[SKIN], skin);

  if (r->cup) {
    v3 c = sub(p, add(r->ha[0].wrist, V(-.072f, .024f, .052f)));
    float cup = maxf(len(V(c.x, c.z, 0)) - (.032f + c.y * .09f), fabsf(c.y) - .052f);
    D[CUPM] = minf(D[CUPM], cup);
  }
}

static float map(const Rig *r, v3 p, int *m) {
  float D[NMAT];
  bodyMap(r, p, D);
  int best = 0;
  for (int i = 1; i < NMAT; i++) if (D[i] < D[best]) best = i;
  if (m) *m = best;
  return D[best];
}
static float dist(const Rig *r, v3 p) { return map(r, p, 0); }

/* ---------------------------------------------------------------- light */

static float shade(const Rig *r, v3 p, v3 l, float soft, float far) {
  float k = 1, t = .012f;
  for (int i = 0; i < 26 && t < far; i++) {
    float d = dist(r, add(p, mul(l, t)));
    k = minf(k, .5f + .5f * d / (soft * t));
    if (k <= 0) return 0;
    t += clampf(d * .9f, .009f, .06f);
  }
  k = clampf(k, 0, 1);
  return k * k * (3 - 2 * k);
}
static float occlusion(const Rig *r, v3 p, v3 n) {
  float o = 0, w = 1;
  for (int i = 1; i <= 5; i++) {
    float h = .012f * i * i * .42f + .006f;
    o += (h - dist(r, add(p, mul(n, h)))) * w / h;
    w *= .72f;
  }
  return clampf(1 - o * .36f, 0, 1);
}

static v3 colourOf(const Rig *r, int m, v3 p, v3 n, float *cloth, float *gloss) {
  const Who *w = r->w;
  *cloth = 0; *gloss = 0;
  v3 b = rotY(p, -r->yaw);
  v3 q = b; q.y -= .45f; q = rotX(q, -r->lean); q.y += .45f;
  v3 h = sub(q, V(0, 1.09f, -.02f));
  h = rotX(rotZ(rotY(h, -r->turn), -r->tilt), -r->nod);
  h = mul(sub(h, V(0, .105f, .022f)), 1 / HEAD);
  switch (m) {
    case SKIN: {
      v3 c = w->skin;
      *gloss = .32f;
      if (len(h) < .16f) {
        float flush = expf(-powf(len(V((fabsf(h.x) - .037f) / .02f, (h.y + .03f) / .016f, 0)), 2)) * .5f + expf(-powf(len(sub(h, V(0, -.028f, .1f))) / .014f, 2)) * .6f;
        c = V(c.x * (1 + .06f * flush), c.y * (1 - .13f * flush), c.z * (1 - .13f * flush));
        float socket = expf(-powf(len(V((fabsf(h.x) - .031f) / .018f, (h.y - .004f) / .012f, 0)), 2)) * (h.z > .03f);
        c = mul(c, 1 - .2f * socket);
        if (!w->woman) {
          float jaw = sstep(-.03f, -.06f, h.y) * sstep(-.03f, .03f, h.z);
          c = lerp(c, mul(add(c, V(0, .01f, .02f)), .72f), jaw * .3f);
        }
        if (w->style == BUZZ || w->style == BALD) c = lerp(c, w->hair, (w->style == BUZZ ? .5f : .06f) * sstep(.03f, .06f, h.y + (h.z < 0 ? .03f : -.02f)));
        if (w->older) c = mul(c, 1 - .1f * sstep(.5f, .7f, noise(V(h.x * 30, h.y * 190, h.z * 30))) * sstep(.03f, .05f, h.y));
      }
      return mul(c, .96f + .08f * noise(mul(h, 70)));
    }
    case HAIR: {
      float s = noise(V(h.x * 170, h.y * 26, h.z * 170));
      *gloss = .5f;
      return mul(w->hair, .62f + .76f * s);
    }
    case BROW: return mul(w->hair, .55f);
    case HAT: *gloss = .05f; return mul(w->tie, .9f + .2f * noise(mul(h, 400)));
    case TOP: {
      *cloth = w->tint;
      v3 c = w->top;
      float weave = .94f + .12f * noise(mul(q, 420));
      if (w->pattern == 1) { /* checks */
        float u = q.x * 26, v = q.y * 26;
        float k = (fabsf(u - roundf(u)) < .17f ? .45f : 0) + (fabsf(v - roundf(v)) < .17f ? .45f : 0) + (fabsf(u * .5f + .25f - roundf(u * .5f + .25f)) < .04f ? .3f : 0);
        c = mul(c, 1 - k * .75f);
      } else if (w->pattern == 2) { /* hoops */
        float v = q.y * 17;
        if (v - floorf(v) < .42f) c = mul(c, .38f);
      } else if (w->pattern == 4) { /* a yoke in another tone */
        if (q.y > .895f) c = mul(c, .5f);
      }
      *gloss = w->wear == SUIT ? .06f : .03f;
      return mul(c, weave);
    }
    case UNDER: *gloss = .04f; return w->under;
    case TIE: { float v = (q.y + q.x) * 70; *gloss = .12f; return mul(w->tie, v - floorf(v) < .3f ? 1.5f : 1); }
    case LEGS: return mul(w->legs, .92f + .16f * noise(mul(p, 300)));
    case EYE: {
      float x = fabsf(h.x) - .031f, y = h.y - .0035f;
      float d = sqrtf(x * x + y * y);
      *gloss = .9f;
      return d < .0062f ? V(.035f, .022f, .015f) : V(.5f, .47f, .45f);
    }
    case LIP: *gloss = .3f; { v3 c = w->skin; return w->woman ? V(c.x * .72f + .06f, c.y * .4f, c.z * .42f) : V(c.x * .72f, c.y * .52f, c.z * .52f); }
    case TEETH: *gloss = .3f; return V(.62f, .59f, .54f);
    case FRAME: *gloss = .7f; return V(.014f, .012f, .012f);
    default: *gloss = .15f; return V(.6f, .58f, .54f);
  }
}

typedef struct { float r, g, b, a, left, right, cloth; } Px;

static Px look(const Rig *r, v3 o) {
  Px out = {0};
  v3 rd = V(0, 0, -1);
  float t = 0;
  int m = 0;
  float d = 0;
  int hit = 0;
  for (int i = 0; i < 130; i++) {
    d = map(r, add(o, mul(rd, t)), &m);
    if (d < .0006f) { hit = 1; break; }
    t += d * .8f;
    if (t > 1.7f) break;
  }
  if (!hit) return out;
  v3 p = add(o, mul(rd, t));
  const float e = .0009f;
  v3 n = nrm(add(add(mul(V(1, -1, -1), dist(r, add(p, V(e, -e, -e)))), mul(V(-1, -1, 1), dist(r, add(p, V(-e, -e, e))))),
                 add(mul(V(-1, 1, -1), dist(r, add(p, V(-e, e, -e)))), mul(V(1, 1, 1), dist(r, add(p, V(e, e, e)))))));
  float cloth, gloss;
  v3 c = colourOf(r, m, p, n, &cloth, &gloss);
  float ao = occlusion(r, p, n);
  v3 q = add(p, mul(n, .0025f));
  v3 view = V(0, 0, 1);

  /* The table's lamps: ahead, a little to one side and just above. */
  v3 K = nrm(V(.5f, .42f, 1));
  float ndl = dot(n, K);
  float sh = ndl > -.3f ? shade(r, q, K, .13f, .5f) : 0;
  v3 dif;
  if (m == SKIN || m == LIP) {
    /* light bleeds through skin, red furthest */
    dif = V(clampf((ndl + .32f) / 1.32f, 0, 1), clampf((ndl + .14f) / 1.14f, 0, 1), clampf((ndl + .08f) / 1.08f, 0, 1));
    dif = V(dif.x * mixf(sh, 1, .16f), dif.y * mixf(sh, 1, .05f), dif.z * sh);
  } else { float k = clampf((ndl + .06f) / 1.06f, 0, 1) * sh; dif = V(k, k, k); }
  v3 F = nrm(V(-.75f, .1f, .8f));
  float fill = clampf(dot(n, F) * .6f + .4f, 0, 1) * ao;
  float sky = (.5f + .5f * n.y) * ao;
  v3 L = add(mul(dif, 1.02f), V(fill * .2f + sky * .2f + .025f * ao, fill * .2f + sky * .21f + .025f * ao, fill * .21f + sky * .24f + .028f * ao));
  v3 col = had(c, L);
  v3 H = nrm(add(K, view));
  if (m == HAIR) {
    v3 T = nrm(add(V(.12f * (noise(mul(p, 60)) - .5f), -1, .25f), mul(n, .3f * (noise(mul(p, 140)) - .5f))));
    float s = sqrtf(maxf(0, 1 - dot(T, H) * dot(T, H)));
    float k = powf(s, 60) * .42f * sh * maxf(0, ndl + .2f) + powf(s, 12) * .03f;
    col = add(col, V(k * (.03f + c.x * 1.4f), k * (.028f + c.y * 1.4f), k * (.026f + c.z * 1.4f)));
  } else {
    float s = powf(maxf(0, dot(n, H)), m == EYE || m == FRAME ? 160 : m == SKIN ? 22 : 16) * gloss * sh;
    s *= m == EYE ? 3 : m == SKIN ? .42f : .7f;
    col = add(col, V(s, s * .97f, s * .92f));
    if (cloth > 0 || m == UNDER) { float f = powf(1 - maxf(0, n.z), 3) * .07f * ao; col = add(col, mul(c, f * 2)); }
  }
  /* In front of the chest, legs and laps are in the shade of the next row. */
  float low = mixf(.3f, 1, sstep(.42f, .86f, p.y));
  out.r = col.x * low; out.g = col.y * low; out.b = col.z * low;
  out.a = 1;
  out.cloth = cloth;
  float tone = .2f + .8f * powf(.3f * c.x + .55f * c.y + .15f * c.z, .6f);
  for (int s = 0; s < 2; s++) {
    v3 B = nrm(V(s ? 1 : -1, .8f, -.62f));
    float k = maxf(0, dot(n, B));
    if (k > .001f) k *= shade(r, q, B, .1f, .35f);
    float edge = powf(1 - clampf(n.z, 0, 1), 2.2f);
    float v = (k * .75f + k * edge * 1.1f) * tone * (m == HAIR ? 1.3f : 1) * mixf(.4f, 1, sstep(.5f, .9f, p.y));
    if (s) out.right = v; else out.left = v;
  }
  return out;
}

/* ---------------------------------------------------------------- the cast */

static v3 hex(unsigned h) {
  float c[3] = {((h >> 16) & 255) / 255.f, ((h >> 8) & 255) / 255.f, (h & 255) / 255.f};
  for (int i = 0; i < 3; i++) c[i] = c[i] <= .04045f ? c[i] / 12.92f : powf((c[i] + .055f) / 1.055f, 2.4f);
  return V(c[0], c[1], c[2]);
}

#include "cast.h"

int main(int argc, char **argv) {
  int W = atoi(argv[1]), H = atoi(argv[2]), aa = atoi(argv[3]);
  int from = atoi(argv[4]), to = atoi(argv[5]); /* cells */
  for (int i = 0; i < (int)(sizeof CAST / sizeof CAST[0]); i++) {
    Who *w = &CAST[i];
    w->skin = hex(w->cSkin); w->hair = hex(w->cHair); w->top = hex(w->cTop);
    w->under = hex(w->cUnder); w->tie = hex(w->cTie); w->legs = hex(w->cLegs);
    if (!w->build) w->build = 1;
    if (!w->face) w->face = 1;
    if (!w->tall) w->tall = 1;
  }
  CAST_ = CAST;
  float width = FRAME_W, y0 = FRAME_Y;
  float px = width / W;
  float *img = malloc(sizeof(float) * 7 * W * H);
  int n = (int)(sizeof CAST / sizeof CAST[0]);
  if (argc > 7 && !strcmp(argv[7], "count")) { printf("%d %d\n", n, POSES); return 0; }
  FILE *f = fopen(argv[6], "wb");
  for (int cell = from; cell < to && cell < n * POSES; cell++) {
    Rig r;
    rigUp(&r, &CAST[cell / POSES], cell % POSES);
    float s = CAST[cell / POSES].tall;
#pragma omp parallel for schedule(dynamic, 2)
    for (int j = 0; j < H; j++)
      for (int i = 0; i < W; i++) {
        Px a = {0};
        for (int k = 0; k < aa * aa; k++) {
          float dx = ((k % aa) + .5f) / aa, dy = ((k / aa) + .5f) / aa;
          v3 o = V((i + dx - W * .5f) * px / s, (y0 + (H - j - dy) * px) / s, .85f);
          Px c = look(&r, o);
          a.r += c.r; a.g += c.g; a.b += c.b; a.a += c.a; a.left += c.left; a.right += c.right; a.cloth += c.cloth;
        }
        float *q = img + 7 * (j * W + i), k = 1.f / (aa * aa);
        q[0] = a.r * k; q[1] = a.g * k; q[2] = a.b * k; q[3] = a.a * k; q[4] = a.left * k; q[5] = a.right * k; q[6] = a.cloth * k;
      }
    fwrite(img, sizeof(float), 7 * W * H, f);
    fflush(f);
  }
  fclose(f);
  return 0;
}
