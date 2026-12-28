// Win32 bridge for the shared offline speech worker. One child per window.
#include <windows.h>
#include <stdint.h>
#include <wchar.h>
#include <string.h>

static HANDLE child, reader, job;
static uint8_t pending[32768];
static size_t used;

uint64_t oi_voice_pause(void) { Sleep(10); return 0; }

static BOOL fixture_ready(const wchar_t *directory) {
    static const wchar_t *files[] = {
        L"answer-1.wav", L"answer-2.wav", L"question.wav", L"followup.wav", L"feedback.wav"
    };
    wchar_t path[4120];
    for (size_t i = 0; i < ARRAYSIZE(files); i++) {
        if (swprintf_s(path, ARRAYSIZE(path), L"%ls\\%ls", directory, files[i]) < 0) return FALSE;
        DWORD attr = GetFileAttributesW(path);
        if (i < 2) {
            if (attr == INVALID_FILE_ATTRIBUTES || (attr & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT))) return FALSE;
        } else if (attr != INVALID_FILE_ATTRIBUTES || GetLastError() != ERROR_FILE_NOT_FOUND) return FALSE;
    }
    return TRUE;
}

static void close_handle(HANDLE *h) {
    if (*h && *h != INVALID_HANDLE_VALUE) CloseHandle(*h);
    *h = NULL;
}

uint64_t oi_voice_stop(void) {
    close_handle(&job); // Includes descendants if the user closes during startup.
    if (child && WaitForSingleObject(child, 0) != WAIT_OBJECT_0) {
        TerminateProcess(child, 1);
        WaitForSingleObject(child, 1000);
    }
    close_handle(&reader);
    close_handle(&child);
    SecureZeroMemory(pending, sizeof pending);
    used = 0;
    return 0;
}

uint64_t oi_voice_start(uint64_t mode, int64_t rate, const uint8_t *fixture, uint64_t length) {
    static const wchar_t *modes[] = {
        L"interview", L"language", L"social_skills", L"study", L"speech_practice", L"free_conversation"
    };
    static const unsigned char command[] = {
#embed "worker-command.bin"
    };
    wchar_t exe[MAX_PATH], folder[4096], speed[8], args[sizeof command / sizeof(wchar_t)];
    HANDLE writer = NULL, sink = NULL;
    SECURITY_ATTRIBUTES sa = {sizeof sa, NULL, TRUE};
    STARTUPINFOW si = {.cb=sizeof si, .dwFlags=STARTF_USESTDHANDLES};
    PROCESS_INFORMATION pi = {0};
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits = {0};
    limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    oi_voice_stop();
    if (mode >= ARRAYSIZE(modes) || rate < -3 || rate > 3 || length > 4095) return 0;
    if (length) {
        int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (LPCCH)fixture, (int)length, folder, 4095);
        if (!n || wmemchr(folder, 0, n)) return 0;
        folder[n] = 0;
        if (!fixture_ready(folder)) return 0;
    }
    UINT n = GetSystemDirectoryW(exe, MAX_PATH);
    if (!n || n >= MAX_PATH || wcscat_s(exe, MAX_PATH, L"\\WindowsPowerShell\\v1.0\\powershell.exe")) return 0;
    memcpy(args, command, sizeof command);
    swprintf_s(speed, ARRAYSIZE(speed), L"%lld", (long long)rate);
    job = CreateJobObjectW(NULL, NULL);
    if (!job || !SetInformationJobObject(job, JobObjectExtendedLimitInformation, &limits, sizeof limits)
        || !CreatePipe(&reader, &writer, &sa, 0) || !SetHandleInformation(reader, HANDLE_FLAG_INHERIT, 0)) goto failed;
    sink = CreateFileW(L"NUL", GENERIC_READ | GENERIC_WRITE, FILE_SHARE_READ | FILE_SHARE_WRITE, &sa, OPEN_EXISTING, 0, NULL);
    if (sink == INVALID_HANDLE_VALUE) goto failed;
    si.hStdInput = si.hStdError = sink;
    si.hStdOutput = writer;
    // An inherited test variable must never redirect a real interview.
    if (!SetEnvironmentVariableW(L"OI_TEST_INPUT", length ? folder : L"")
        || !SetEnvironmentVariableW(L"OI_MODE", modes[mode])
        || !SetEnvironmentVariableW(L"OI_RATE", speed)
        || !CreateProcessW(exe, args, NULL, NULL, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED,
                           NULL, NULL, &si, &pi)) goto failed;
    child = pi.hProcess;
    if (!AssignProcessToJobObject(job, child) || ResumeThread(pi.hThread) == (DWORD)-1) goto failed;
    close_handle(&pi.hThread);
    close_handle(&writer);
    close_handle(&sink);
    return 1;
failed:
    close_handle(&pi.hThread);
    close_handle(&writer);
    close_handle(&sink);
    oi_voice_stop();
    return 0;
}

// Zero means no complete line. An out-of-bounds count means EOF or a malformed worker.
uint64_t oi_voice_line(uint8_t *out, uint64_t cap) {
    for (;;) {
        uint8_t *end = memchr(pending, '\n', used);
        if (end) {
            size_t skip = (size_t)(end - pending) + 1;
            size_t n = skip - 1;
            if (n && pending[n - 1] == '\r') n--;
            if (!n || n > cap) return cap + 1;
            memcpy(out, pending, n);
            used -= skip;
            memmove(pending, pending + skip, used);
            return n;
        }
        DWORD available, got;
        if (!reader || used == sizeof pending || !PeekNamedPipe(reader, NULL, 0, NULL, &available, NULL)) return cap + 1;
        if (!available) return WaitForSingleObject(child, 0) == WAIT_TIMEOUT ? 0 : cap + 1;
        DWORD room = (DWORD)(sizeof pending - used);
        if (!ReadFile(reader, pending + used, min(room, available), &got, NULL) || !got) return cap + 1;
        used += got;
    }
}
