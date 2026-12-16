//go:build unix && !linux

package main

import "syscall"

// dupTo points newfd at oldfd.
func dupTo(oldfd, newfd int) error { return syscall.Dup2(oldfd, newfd) }
