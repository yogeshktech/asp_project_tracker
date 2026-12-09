using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using project_tracker_madhu.BusinessLayer.Authentication;
using project_tracker_madhu.Models.Requests;

namespace project_tracker_madhu.Controllers;

[ApiController]
[Route("api/auth")]
public class AuthController : ControllerBase
{
    private readonly IAuthService _authService;

    public AuthController(IAuthService authService) => _authService = authService;

    [HttpPost("login")]
    [AllowAnonymous]
    public async Task<IActionResult> Login([FromBody] LoginRequestDto request)
    {
        project_tracker_madhu.Models.Responses.LoginResponseDto? result;
        try
        {
            result = await _authService.LoginAsync(request);
        }
        catch (AccountInactiveException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message, code = "ACCOUNT_INACTIVE" });
        }
        if (result == null)
            return Unauthorized(new { message = "Invalid email or password." });
        return Ok(result);
    }

    [HttpPost("forgot-password")]
    [AllowAnonymous]
    public async Task<IActionResult> ForgotPassword([FromBody] ForgotPasswordRequestDto request)
    {
        try
        {
            await _authService.RequestPasswordResetAsync(request);
        }
        catch (AccountInactiveException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message, code = "ACCOUNT_INACTIVE" });
        }
        catch (PasswordResetException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        return Ok(new { message = "If this email is registered, a 6-digit reset code has been sent to it." });
    }

    [HttpPost("reset-password")]
    [AllowAnonymous]
    public async Task<IActionResult> ResetPassword([FromBody] ResetPasswordRequestDto request)
    {
        try
        {
            await _authService.ResetPasswordAsync(request);
        }
        catch (AccountInactiveException ex)
        {
            return StatusCode(StatusCodes.Status403Forbidden, new { message = ex.Message, code = "ACCOUNT_INACTIVE" });
        }
        catch (PasswordResetException ex)
        {
            return BadRequest(new { message = ex.Message });
        }
        return Ok(new { message = "Your password has been reset. Please sign in with your new password." });
    }

    [HttpPost("logout")]
    [Authorize]
    public async Task<IActionResult> Logout()
    {
        await _authService.LogoutAsync();
        return Ok(new { message = "Logged out." });
    }
}
