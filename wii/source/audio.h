#ifndef WW_AUDIO_H
#define WW_AUDIO_H
// returns 0 when the sound bank is missing (the game then runs silent)
int ww_audio_init(const char *path, void (*progress)(const char *what));
void ww_audio_sfx(const char *name, float vol);
void ww_audio_music(const char *name); // NULL = silence; cross-fades
void ww_audio_update(float dt);
void ww_audio_volume(float music, float sfx);
#endif
