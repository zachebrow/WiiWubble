// Line-based TCP client for the WiiWubble protocol.
#include <gccore.h>
#include <network.h>
#include <string.h>
#include <stdio.h>
#include <errno.h>
#include <unistd.h>
#ifndef F_GETFL
#define F_GETFL 3
#define F_SETFL 4
#endif
#include "net.h"

static s32 sock = -1;
static char rbuf[16384];
static int rlen = 0;
static char ip[16];

int ww_net_start(char *err, int errlen) {
  s32 r; int tries = 0;
  while ((r = net_init()) == -EAGAIN && tries++ < 200) usleep(50000);
  if (r < 0) { snprintf(err, errlen, "Network init failed (%d). Is the Wii online?", r); return 0; }
  if (if_config(ip, NULL, NULL, true, 20) < 0) { snprintf(err, errlen, "Could not get an IP address."); return 0; }
  return 1;
}

const char *ww_net_local_ip(void) { return ip; }

int ww_net_open(const char *host, int port, char *err, int errlen) {
  struct sockaddr_in sa;
  memset(&sa, 0, sizeof sa);
  sa.sin_family = AF_INET; sa.sin_port = htons(port); sa.sin_len = sizeof sa;
  if (!inet_aton(host, &sa.sin_addr)) {
    struct hostent *he = net_gethostbyname((char *)host);
    if (!he || !he->h_addr_list || !he->h_addr_list[0]) { snprintf(err, errlen, "Unknown server %s", host); return 0; }
    memcpy(&sa.sin_addr, he->h_addr_list[0], 4);
  }
  sock = net_socket(AF_INET, SOCK_STREAM, IPPROTO_IP);
  if (sock < 0) { snprintf(err, errlen, "socket() failed %d", sock); return 0; }
  s32 r = net_connect(sock, (struct sockaddr *)&sa, sizeof sa);
  if (r < 0) { snprintf(err, errlen, "Could not connect to %s:%d (%d)", host, port, r); net_close(sock); sock = -1; return 0; }
  u32 one = 1; net_setsockopt(sock, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
  int fl = net_fcntl(sock, F_GETFL, 0); net_fcntl(sock, F_SETFL, fl | 4 /* IOS_O_NONBLOCK */);
  return 1;
}

int ww_net_connected(void) { return sock >= 0; }

void ww_net_sendline(const char *line) {
  if (sock < 0) return;
  char buf[512]; int n = snprintf(buf, sizeof buf, "%s\n", line);
  int off = 0;
  while (off < n) {
    s32 w = net_send(sock, buf + off, n - off, 0);
    if (w == -EAGAIN) { usleep(1000); continue; }
    if (w <= 0) { net_close(sock); sock = -1; return; }
    off += w;
  }
}

// Calls cb for each complete line received. Returns 0 if the connection dropped.
int ww_net_poll(void (*cb)(char *line)) {
  if (sock < 0) return 0;
  for (;;) {
    if (rlen >= (int)sizeof rbuf - 1) rlen = 0; // overflow: drop
    s32 r = net_recv(sock, rbuf + rlen, sizeof rbuf - 1 - rlen, 0);
    if (r == -EAGAIN) break;
    if (r <= 0) { net_close(sock); sock = -1; return 0; }
    rlen += r;
    int start = 0;
    for (int i = 0; i < rlen; i++) if (rbuf[i] == '\n') { rbuf[i] = 0; cb(rbuf + start); start = i + 1; }
    memmove(rbuf, rbuf + start, rlen - start); rlen -= start;
  }
  return 1;
}
