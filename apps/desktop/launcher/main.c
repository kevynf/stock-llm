#include <windows.h>
#include <pathcch.h>

int WINAPI wWinMain(HINSTANCE instance, HINSTANCE previous, PWSTR arguments, int show) {
    static WCHAR directory[PATHCCH_MAX_CCH], executable[PATHCCH_MAX_CCH];
    STARTUPINFOW startup = { sizeof(startup) };
    PROCESS_INFORMATION process = { 0 };
    DWORD length = GetModuleFileNameW(NULL, directory, ARRAYSIZE(directory));
    if (!length || length >= ARRAYSIZE(directory) ||
        FAILED(PathCchRemoveFileSpec(directory, ARRAYSIZE(directory))) ||
        FAILED(PathCchAppend(directory, ARRAYSIZE(directory), L"app\\bin")) ||
        FAILED(PathCchCombine(executable, ARRAYSIZE(executable), directory, L"launcher.exe")) ||
        !CreateProcessW(executable, NULL, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, directory, &startup, &process)) {
        MessageBoxW(NULL, L"Cannot start app\\bin\\launcher.exe. Extract the complete archive first.", L"StockLLM", MB_ICONERROR);
        return 1;
    }
    CloseHandle(process.hThread);
    CloseHandle(process.hProcess);
    return 0;
}
