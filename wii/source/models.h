#pragma once
typedef struct { float x, y, z; unsigned char r, g, b; } WWVert;
typedef struct { const char *name; float pivot[3]; int count; const WWVert *v; } WWPart;
typedef struct { const char *name; int nparts; const WWPart *parts; } WWModel;
extern const WWModel ww_models[];
extern const int ww_model_count;
