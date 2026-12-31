#define UNICODE
#include <windows.h>
#include <math.h>
#include <strsafe.h>
#include "splash.h"

static HICON icon;
static HFONT font;
static UINT dpi;
static ULONGLONG started;
static unsigned frames;
static unsigned changes;
static BOOL hidden;
static BOOL animate = TRUE;
static DWORD firstFrame, maxGap, lastFrame;

static int scale(int value) {
    return MulDiv(value, dpi, 96);
}

static void drawProgress(HDC dc, int center) {
    int width = scale(148), height = scale(4);
    int top = scale(137) - height / 2;
    double radius = height * 0.5;
    double t = (GetTickCount64() - started) % 1450 / 1450.0;
    double phase = t * (0.6 + 0.4 * t * (3 - 2 * t));
    double head = -0.10 + 1.37 * phase;
    double tail = 0.27 + 0.17 * (1 - fabs(2 * phase - 1));
    HBRUSH brush = GetStockObject(DC_BRUSH);
    for (int x = 0; x < width; x++) {
        double distance = head - (x + 0.5) / width;
        double fade = min(1.0, fabs(distance) / (distance < 0 ? 0.10 : tail));
        double light = animate ? 1 - fade * fade * (3 - 2 * fade) : 0.34;
        int shade = (int)(51 + 191 * light);
        COLORREF color = RGB(shade, shade + (int)(2 + 4 * light), shade + (int)(6 + 7 * light));
        int left = center - width / 2 + x;
        RECT strip = {left, top, left + 1, top + height};
        double edge = radius - min(x, width - x - 1) - 0.5;
        if (edge > 0) {
            int inset = (int)(radius - sqrt(radius * radius - edge * edge) + 0.5);
            strip.top += inset;
            strip.bottom -= inset;
        }
        SetDCBrushColor(dc, color);
        FillRect(dc, &strip, brush);
    }
}

static void draw(HDC dc, RECT bounds) {
    int center = bounds.right / 2;
    DrawIconEx(dc, center - scale(24), scale(30), icon, scale(48), scale(48), 0, NULL, DI_NORMAL);
    SelectObject(dc, font);
    SetBkMode(dc, TRANSPARENT);
    SetTextColor(dc, RGB(245, 245, 245));
    RECT label = { 0, scale(88), bounds.right, scale(116) };
    DrawTextW(dc, L"StockLLM", -1, &label, DT_CENTER | DT_VCENTER | DT_SINGLELINE);
    drawProgress(dc, center);
}

static LRESULT CALLBACK splashProc(HWND window, UINT message, WPARAM w, LPARAM l) {
    if (message == WM_TIMER && !hidden) {
        RECT rect;
        GetClientRect(window, &rect);
        rect.top = scale(134);
        rect.bottom = scale(140);
        InvalidateRect(window, &rect, FALSE);
        return 0;
    }
    if (message == WM_PAINT || (hidden && message == WM_TIMER)) {
        PAINTSTRUCT paint;
        RECT rect;
        GetClientRect(window, &rect);
        HDC screen = message == WM_PAINT ? BeginPaint(window, &paint) : GetDC(window);
        HDC buffer = CreateCompatibleDC(screen);
        HBITMAP bitmap = CreateCompatibleBitmap(screen, rect.right, rect.bottom);
        HGDIOBJ previous = SelectObject(buffer, bitmap);
        RECT dirty = hidden ? rect : paint.rcPaint;
        SetDCBrushColor(buffer, RGB(20, 20, 22));
        FillRect(buffer, &dirty, GetStockObject(DC_BRUSH));
        if (dirty.top < scale(134) || dirty.bottom > scale(140)) {
            draw(buffer, rect);
        } else {
            drawProgress(buffer, rect.right / 2);
        }
        if (hidden) {
            static COLORREF previousPixel;
            COLORREF pixel = GetPixel(buffer, rect.right / 2, scale(137));
            if (frames && pixel != previousPixel) changes++;
            previousPixel = pixel;
            DWORD elapsed = (DWORD)(GetTickCount64() - started);
            if (!frames) firstFrame = elapsed;
            if (elapsed - lastFrame > maxGap) maxGap = elapsed - lastFrame;
            lastFrame = elapsed;
            frames++;
        } else {
            BitBlt(screen, dirty.left, dirty.top, dirty.right - dirty.left, dirty.bottom - dirty.top,
                buffer, dirty.left, dirty.top, SRCCOPY);
        }
        SelectObject(buffer, previous);
        DeleteObject(bitmap);
        DeleteDC(buffer);
        if (message == WM_PAINT) EndPaint(window, &paint);
        else ReleaseDC(window, screen);
        return 0;
    }
    return DefWindowProcW(window, message, w, l);
}

static HWND createSplash(HINSTANCE instance) {
    started = GetTickCount64();
    dpi = GetDpiForSystem();
    WNDCLASSW cls = { 0 };
    cls.lpfnWndProc = splashProc;
    cls.hInstance = instance;
    cls.hCursor = LoadCursorW(NULL, IDC_ARROW);
    cls.lpszClassName = L"StockLLMStartup";
    if (!RegisterClassW(&cls)) return NULL;
    RECT area;
    if (!SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0)) return NULL;
    int width = scale(320), height = scale(176);
    HWND window = CreateWindowExW(WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE, cls.lpszClassName, L"StockLLM",
        WS_POPUP, (area.left + area.right - width) / 2, (area.top + area.bottom - height) / 2,
        width, height, NULL, NULL, instance, NULL);
    if (!window) return NULL;
    int diameter = scale(32);
    HRGN corners = CreateRoundRectRgn(0, 0, width + 1, height + 1, diameter, diameter);
    if (corners && !SetWindowRgn(window, corners, FALSE)) DeleteObject(corners);
    icon = LoadImageW(instance, MAKEINTRESOURCEW(2), IMAGE_ICON, scale(48), scale(48), LR_SHARED);
    font = CreateFontW(-scale(20), 0, 0, 0, FW_SEMIBOLD, FALSE, FALSE, FALSE, DEFAULT_CHARSET,
        0, 0, CLEARTYPE_QUALITY, 0, L"Segoe UI");
    SystemParametersInfoW(SPI_GETCLIENTAREAANIMATION, 0, &animate, 0);
    if (animate) SetTimer(window, 1, 16, NULL);
    if (hidden) {
        SendMessageW(window, WM_TIMER, 1, 0);
    } else {
        ShowWindow(window, SW_SHOWNOACTIVATE);
        UpdateWindow(window);
    }
    return window;
}

static DWORD WINAPI runSplash(void *ready) {
    HWND window = createSplash(GetModuleHandleW(NULL));
    if (!window) return 1;
    DWORD result = WAIT_TIMEOUT;
    while (IsWindow(window) && GetTickCount64() - started < 120000) {
        result = MsgWaitForMultipleObjects(1, &ready, FALSE, 1000, QS_ALLINPUT);
        if (result == WAIT_TIMEOUT) continue;
        if (result != WAIT_OBJECT_0 + 1) break;
        MSG msg;
        while (PeekMessageW(&msg, NULL, 0, 0, PM_REMOVE)) {
            DispatchMessageW(&msg);
        }
    }
    if (IsWindow(window)) DestroyWindow(window);
    DeleteObject(font);
    if (hidden) {
        char line[192];
        StringCchPrintfA(line, ARRAYSIZE(line), "Native splash: first=%lu ms, frames=%u, changes=%u, maxGap=%lu ms, elapsed=%llu ms\r\n",
            firstFrame, frames, changes, maxGap, GetTickCount64() - started);
        DWORD written;
        WriteFile(GetStdHandle(STD_OUTPUT_HANDLE), line, lstrlenA(line), &written, NULL);
    }
    return result == WAIT_OBJECT_0 ? 0 : 1;
}

HANDLE startSplash(HANDLE ready, BOOL verify) {
    hidden = verify;
    SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    return CreateThread(NULL, 0, runSplash, ready, 0, NULL);
}
