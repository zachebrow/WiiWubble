#pragma once
int ww_net_start(char *err, int errlen);
const char *ww_net_local_ip(void);
int ww_net_open(const char *host, int port, char *err, int errlen);
int ww_net_connected(void);
void ww_net_sendline(const char *line);
int ww_net_poll(void (*cb)(char *line));
