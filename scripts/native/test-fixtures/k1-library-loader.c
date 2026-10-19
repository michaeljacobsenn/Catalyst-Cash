// Disposable TEST loader: positive/negative controls for the OS library-validation flag.
#include <dlfcn.h>
#include <stdio.h>
#include <string.h>
int main(int argc, char **argv) {
    if (argc != 2 || !argv[1] || argv[1][0] != '/') return 78;
    void *handle = dlopen(argv[1], RTLD_NOW | RTLD_LOCAL);
    if (!handle) {
        const char *error = dlerror();
        fputs(error ? error : "DLOPEN_REFUSED", stderr);
        fputc('\n', stderr);
        return 78;
    }
    if (dlclose(handle) != 0) return 79;
    puts("TEST_LIBRARY_LOADED");
    return 0;
}
