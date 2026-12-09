using System.Security.Cryptography;
using project_tracker_madhu.Common;
using project_tracker_madhu.DatabaseLayer.Authentication;
using project_tracker_madhu.DatabaseLayer.Users;
using project_tracker_madhu.Models.Requests;
using project_tracker_madhu.Models.Responses;

namespace project_tracker_madhu.BusinessLayer.Authentication;

public interface IAuthService
{
    Task<LoginResponseDto?> LoginAsync(LoginRequestDto request);
    Task LogoutAsync();
    Task RequestPasswordResetAsync(ForgotPasswordRequestDto request);
    Task ResetPasswordAsync(ResetPasswordRequestDto request);
}

public class AccountInactiveException : Exception
{
    public AccountInactiveException()
        : base("Your account is inactive or suspended. Please contact your IT Manager.") { }
}

public class PasswordResetException : Exception
{
    public PasswordResetException(string message) : base(message) { }
}

public class AuthService : IAuthService
{
    private const int ResetCodeValidMinutes = 15;
    private const int MaxResetAttempts = 5;
    private const int ResendCooldownSeconds = 60;
    private const int MinPasswordLength = 8;

    private readonly IAuthRepository _repository;
    private readonly IUserRepository _users;
    private readonly IPermissionService _permissions;
    private readonly JwtTokenGenerator _jwt;
    private readonly IEmailService _email;

    public AuthService(IAuthRepository repository, IUserRepository users, IPermissionService permissions, JwtTokenGenerator jwt, IEmailService email)
    {
        _repository = repository;
        _users = users;
        _permissions = permissions;
        _jwt = jwt;
        _email = email;
    }

    public async Task<LoginResponseDto?> LoginAsync(LoginRequestDto request)
    {
        var user = await _repository.GetByEmailAsync(request.Email);
        if (user == null || !PasswordUtility.Verify(request.Password, user.PasswordHash))
            return null;
        if (!user.IsActive)
            throw new AccountInactiveException();

        user.LastLoginAt = DateTime.UtcNow;
        await _repository.UpdateAsync(user);

        var roles = user.UserRoles.Select(r => r.Role.Name).ToList();
        var isAdmin = await _permissions.IsAdminAsync(user.Id);
        var perms = (await _users.GetProjectPermissionsAsync(user.Id))
            .Select(p => new UserProjectPermissionDto
            {
                UserId = p.UserId,
                ProjectId = p.ProjectId,
                Module = p.Module,
                CanView = p.CanView,
                CanEdit = p.CanEdit,
                CanUpdate = p.CanUpdate,
                CanDelete = p.CanDelete,
                FieldPermissions = string.IsNullOrWhiteSpace(p.FieldPermissionsJson) ? new() : System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(p.FieldPermissionsJson) ?? new()
            }).ToList();
        return new LoginResponseDto
        {
            Token = _jwt.CreateToken(user, roles),
            UserId = user.Id,
            Email = user.Email,
            FullName = user.FullName,
            ProfileImageUrl = user.ProfileImageUrl,
            Roles = isAdmin ? new List<string> { "Admin" } : new List<string> { "User" },
            IsAdmin = isAdmin,
            Permissions = perms
        };
    }

    public Task LogoutAsync() => Task.CompletedTask;

    public async Task RequestPasswordResetAsync(ForgotPasswordRequestDto request)
    {
        var email = (request.Email ?? string.Empty).Trim();
        if (email.Length == 0)
            throw new PasswordResetException("Please enter your email address.");

        var user = await _repository.GetByEmailAsync(email);
        // Unknown email: answer exactly like a success so the form cannot be used to find accounts.
        if (user == null)
            return;
        if (!user.IsActive)
            throw new AccountInactiveException();

        // A code issued less than a minute ago is still on its way: do not send another.
        var issuedAt = user.PasswordResetExpiresAt?.AddMinutes(-ResetCodeValidMinutes);
        if (issuedAt.HasValue && DateTime.UtcNow < issuedAt.Value.AddSeconds(ResendCooldownSeconds))
            return;

        var code = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6");
        user.PasswordResetCodeHash = PasswordUtility.Hash(code);
        user.PasswordResetExpiresAt = DateTime.UtcNow.AddMinutes(ResetCodeValidMinutes);
        user.PasswordResetAttempts = 0;
        await _repository.UpdateAsync(user);

        var body = $"Dear {user.FullName},\n\n"
            + $"Your Wisetrack password reset code is: {code}\n\n"
            + $"This code is valid for {ResetCodeValidMinutes} minutes. Enter it on the sign-in page to set a new password.\n\n"
            + "If you did not ask to reset your password, you can ignore this email; your password has not been changed.";
        await _email.SendAsync(new[] { user.Email }, "Wisetrack password reset code", body);
    }

    public async Task ResetPasswordAsync(ResetPasswordRequestDto request)
    {
        const string invalidCode = "The reset code is invalid or has expired. Please request a new code.";
        var newPassword = request.NewPassword ?? string.Empty;
        if (newPassword.Length < MinPasswordLength)
            throw new PasswordResetException($"Password must be at least {MinPasswordLength} characters long.");

        var user = await _repository.GetByEmailAsync((request.Email ?? string.Empty).Trim());
        if (user == null || string.IsNullOrEmpty(user.PasswordResetCodeHash) || user.PasswordResetExpiresAt == null)
            throw new PasswordResetException(invalidCode);
        if (!user.IsActive)
            throw new AccountInactiveException();
        if (DateTime.UtcNow > user.PasswordResetExpiresAt.Value || user.PasswordResetAttempts >= MaxResetAttempts)
        {
            ClearResetCode(user);
            await _repository.UpdateAsync(user);
            throw new PasswordResetException(invalidCode);
        }

        if (!PasswordUtility.Verify((request.Code ?? string.Empty).Trim(), user.PasswordResetCodeHash))
        {
            user.PasswordResetAttempts++;
            await _repository.UpdateAsync(user);
            throw new PasswordResetException("The reset code is incorrect. Please check the code in your email.");
        }

        user.PasswordHash = PasswordUtility.Hash(newPassword);
        user.UpdatedAt = DateTime.UtcNow;
        ClearResetCode(user);
        await _repository.UpdateAsync(user);
    }

    private static void ClearResetCode(Models.Entities.User user)
    {
        user.PasswordResetCodeHash = null;
        user.PasswordResetExpiresAt = null;
        user.PasswordResetAttempts = 0;
    }
}
