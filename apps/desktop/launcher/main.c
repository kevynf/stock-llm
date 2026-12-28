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
    DWORD result = 0;
    WCHAR check[2];
    if (GetEnvironmentVariableW(L"STOCKLLM_DESKTOP_CHECK", check, ARRAYSIZE(check)) == 1 && check[0] == L'1') {
        if (WaitForSingleObject(process.hProcess, INFINITE) != WAIT_OBJECT_0 ||
            !GetExitCodeProcess(process.hProcess, &result)) result = 1;
    }
    CloseHandle(process.hProcess);
    return (int)result;
}
