// Disposable TEST dylib: demonstrate constructor execution only inside the public capability helper.
#include <fcntl.h>
#include <stdlib.h>
#include <unistd.h>
__attribute__((constructor)) static void mark_fixture_load(void) {
    const char *file = getenv("K1_TEST_LIBRARY_MARKER");
    if (!file) _exit(91);
    int fd = open(file, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW, 0600);
    if (fd < 0) _exit(92);
    const char marker[] = "TEST_CONSTRUCTOR_EXECUTED\n";
    if (write(fd, marker, sizeof(marker) - 1) != sizeof(marker) - 1) _exit(93);
    if (close(fd) != 0) _exit(94);
}
