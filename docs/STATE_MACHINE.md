# Node state

A node is online while its last message is newer than 30 seconds, offline afterwards. The node list is kept in memory. With a data folder it is also written to disk and read back after a restart ([ACCOUNTS.md](ACCOUNTS.md)); without one it is lost. At most 256 nodes are kept; messages of further ones are rejected.
