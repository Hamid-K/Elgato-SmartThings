use framework "Foundation"
use scripting additions

on run argv
    set operation to item 1 of argv
    set targetID to item 2 of argv as integer
    if operation is "step" then
        set inputData to current application's NSFileHandle's fileHandleWithStandardInput()'s readDataToEndOfFile()
        set sourceText to (current application's NSString's alloc()'s initWithData:inputData encoding:4) as text
    end if
    if application "Brave Browser" is not running and operation is not "open" then return "closed"
    try
        tell application "Brave Browser"
            if operation is "open" then activate
            if targetID is not 0 then
                repeat with w in windows
                    set matches to (every tab of w whose id is targetID)
                    if (count matches) is 1 then
                        set t to item 1 of matches
                        set pageURL to URL of t
                        if operation is "open" then
                            if pageURL starts with "https://my.smartthings.com/" or pageURL starts with "https://account.samsung.com/" or pageURL starts with "https://account.smartthings.com/" then
                                set index of w to 1
                                repeat with n from 1 to count tabs of w
                                    if id of tab n of w is targetID then set active tab index of w to n
                                end repeat
                                return targetID as text
                            end if
                            exit repeat
                        end if
                        if pageURL does not start with "https://my.smartthings.com/" then return "login"
                        return execute t javascript sourceText
                    end if
                end repeat
            end if
            if operation is not "open" then return "closed"
            if (count windows) = 0 then make new window
            set dashboard to make new tab at end of tabs of front window with properties {URL:"https://my.smartthings.com/"}
            set active tab index of front window to (count tabs of front window)
            return id of dashboard as text
        end tell
    on error errText number errCode
        if errCode is 12 then return "permission"
        if errCode is -1743 then return "automation"
        return "browser"
    end try
end run
