package main

import "syscall"

// dupTo points newfd at oldfd. linux/arm64 has no dup2, so use dup3.
func dupTo(oldfd, newfd int) error { return syscall.Dup3(oldfd, newfd, 0) }
