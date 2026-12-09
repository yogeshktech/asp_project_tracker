using project_tracker_madhu.Common;
using project_tracker_madhu.DatabaseLayer.Users;
using project_tracker_madhu.Models.Entities;
using project_tracker_madhu.Models.Requests;
using project_tracker_madhu.Models.Responses;

namespace project_tracker_madhu.BusinessLayer.Users;

public interface IUserService
{
    Task<List<UserResponseDto>> GetAllAsync();
    Task<UserResponseDto?> GetByIdAsync(long id);
    Task<UserResponseDto?> UpdateMyProfileAsync(long id, UpdateMyProfileRequest request);
    Task<bool> ChangeMyPasswordAsync(long id, ChangeMyPasswordRequest request);
    Task<bool> ResetUserPasswordAsync(long id, AdminResetPasswordRequest request, long actorId);
    Task<UserResponseDto> CreateAsync(CreateUserRequest request, long actorId);
    Task<UserResponseDto?> UpdateAsync(long id, UpdateUserRequest request, long actorId);
    Task<bool> DeleteAsync(long id, long actorId);
    Task<List<Role>> GetRolesAsync();
    Task SetProjectPermissionAsync(UserProjectPermissionDto dto, long? actorId);
    Task ReplaceAccessAsync(long userId, ReplaceUserAccessRequest request, long actorId);
    Task<UserAccessDto> GetAccessAsync(long userId);
    Task<List<UserProjectPermissionDto>> GetProjectPermissionsAsync(long userId);
    Task<List<Permission>> GetPermissionsAsync();
}

public class UserService : IUserService
{
    private readonly IUserRepository _repository;
    private readonly IPermissionService _permissions;
    private readonly IAuditService _audit;
    private readonly IEmailService _email;

    public UserService(IUserRepository repository, IPermissionService permissions, IAuditService audit, IEmailService email)
    {
        _repository = repository;
        _permissions = permissions;
        _audit = audit;
        _email = email;
    }

    public async Task<List<UserResponseDto>> GetAllAsync() =>
        (await _repository.GetAllAsync()).Select(Map).ToList();

    public async Task<UserResponseDto?> GetByIdAsync(long id)
    {
        var user = await _repository.GetByIdAsync(id);
        return user == null ? null : Map(user);
    }

    public async Task<UserResponseDto?> UpdateMyProfileAsync(long id, UpdateMyProfileRequest request)
    {
        var user = await _repository.GetByIdAsync(id);
        if (user == null) return null;
        var email = request.Email.Trim();
        if (await _repository.EmailExistsAsync(email, id))
            throw new InvalidOperationException("That email address is already in use.");
        var image = request.ProfileImageUrl?.Trim();
        if (!string.IsNullOrEmpty(image) &&
            (!(image.StartsWith("data:image/png;base64,", StringComparison.OrdinalIgnoreCase)
                || image.StartsWith("data:image/jpeg;base64,", StringComparison.OrdinalIgnoreCase)
                || image.StartsWith("data:image/webp;base64,", StringComparison.OrdinalIgnoreCase))
              || image.Length > 2_800_000))
            throw new InvalidOperationException("Choose a profile image smaller than 2 MB (PNG, JPEG, or WebP).");
        user.Email = email;
        user.FullName = request.FullName.Trim();
        user.Phone = string.IsNullOrWhiteSpace(request.Phone) ? null : request.Phone.Trim();
        user.ProfileImageUrl = string.IsNullOrEmpty(image) ? null : image;
        user.UpdatedAt = DateTime.UtcNow;
        await _repository.UpdateAsync(user, null);
        return Map(await _repository.GetByIdAsync(id) ?? user);
    }

    public async Task<bool> ChangeMyPasswordAsync(long id, ChangeMyPasswordRequest request)
    {
        var user = await _repository.GetByIdAsync(id);
        if (user == null) return false;
        if (!PasswordUtility.Verify(request.CurrentPassword, user.PasswordHash))
            throw new UnauthorizedAccessException("Current password is incorrect.");
        user.PasswordHash = PasswordUtility.Hash(request.NewPassword);
        user.UpdatedAt = DateTime.UtcNow;
        await _repository.UpdateAsync(user, null);
        return true;
    }

    public async Task<bool> ResetUserPasswordAsync(long id, AdminResetPasswordRequest request, long actorId)
    {
        await EnsureAdminActorAsync(actorId);
        if (string.IsNullOrWhiteSpace(request.NewPassword) || request.NewPassword.Length < 8)
            throw new InvalidOperationException("Password must be at least 8 characters long.");
        var user = await _repository.GetByIdAsync(id);
        if (user == null) return false;
        user.PasswordHash = PasswordUtility.Hash(request.NewPassword);
        user.UpdatedAt = DateTime.UtcNow;
        await _repository.UpdateAsync(user, null);
        await _audit.LogAsync(actorId, "ResetPassword", "User", id);
        return true;
    }

    public async Task<UserResponseDto> CreateAsync(CreateUserRequest request, long actorId)
    {
        await EnsureAdminActorAsync(actorId);
        var roleIds = await RoleIdsForAdminFlagAsync(request.IsAdmin);
        var user = new User
        {
            Email = request.Email,
            FullName = request.FullName,
            Phone = request.Phone,
            PasswordHash = PasswordUtility.Hash(request.Password),
            IsActive = true,
            IsInternal = request.IsInternal,
            CreatedAt = DateTime.UtcNow
        };
        user = await _repository.AddAsync(user, roleIds);
        await ApplyPermissionsAsync(user.Id, request.IsAdmin, request.Permissions);
        await _audit.LogAsync(actorId, "Create", "User", user.Id);
        var phone = string.IsNullOrWhiteSpace(user.Phone) ? "Not provided" : user.Phone;
        var body = $"Welcome to Wisetrack, {user.FullName}!\n\n"
            + "Your user account has been created.\n\n"
            + $"Name: {user.FullName}\nEmail: {user.Email}\nPhone: {phone}\n\n"
            + "Use your email address to sign in. If you forget your password, use the \"Forgot password?\" link on the sign-in page to reset it.";
        await _email.SendAsync(new[] { user.Email }, "Welcome to Wisetrack", body);
        return Map(await _repository.GetByIdAsync(user.Id) ?? user);
    }

    public async Task<UserResponseDto?> UpdateAsync(long id, UpdateUserRequest request, long actorId)
    {
        await EnsureAdminActorAsync(actorId);
        var user = await _repository.GetByIdAsync(id);
        if (user == null) return null;
        user.FullName = request.FullName;
        user.Phone = request.Phone;
        user.IsActive = request.IsActive;
        user.IsInternal = request.IsInternal;
        user.UpdatedAt = DateTime.UtcNow;
        var roleIds = await RoleIdsForAdminFlagAsync(request.IsAdmin);
        await _repository.UpdateAsync(user, roleIds);
        await _audit.LogAsync(actorId, "Update", "User", id);
        return Map(await _repository.GetByIdAsync(id) ?? user);
    }

    public async Task<bool> DeleteAsync(long id, long actorId)
    {
        await EnsureAdminActorAsync(actorId);
        if (id == actorId)
            throw new InvalidOperationException("You cannot delete your own account.");
        var deleted = await _repository.DeleteAsync(id);
        if (deleted) await _audit.LogAsync(actorId, "Delete", "User", id);
        return deleted;
    }

    public Task<List<Role>> GetRolesAsync() => _repository.GetRolesAsync();
    public Task<List<Permission>> GetPermissionsAsync() => _repository.GetPermissionsAsync();
    public async Task<List<UserProjectPermissionDto>> GetProjectPermissionsAsync(long userId) =>
        (await _repository.GetProjectPermissionsAsync(userId)).Select(p => new UserProjectPermissionDto
        {
            UserId = p.UserId, ProjectId = p.ProjectId, ResortId = p.ResortId, Module = p.Module, CanView = p.CanView,
            CanEdit = p.CanEdit, CanUpdate = p.CanUpdate, CanDelete = p.CanDelete,
            FieldPermissions = string.IsNullOrWhiteSpace(p.FieldPermissionsJson) ? new() : System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(p.FieldPermissionsJson) ?? new()
        }).ToList();

    public async Task<UserAccessDto> GetAccessAsync(long userId)
    {
        var isAdmin = await _permissions.IsAdminAsync(userId);
        var perms = (await _repository.GetProjectPermissionsAsync(userId))
            .Select(p => new UserProjectPermissionDto
            {
                UserId = p.UserId,
                ProjectId = p.ProjectId,
                ResortId = p.ResortId,
                Module = p.Module,
                CanView = p.CanView,
                CanEdit = p.CanEdit,
                CanUpdate = p.CanUpdate,
                CanDelete = p.CanDelete,
                FieldPermissions = string.IsNullOrWhiteSpace(p.FieldPermissionsJson) ? new() : System.Text.Json.JsonSerializer.Deserialize<Dictionary<string, string>>(p.FieldPermissionsJson) ?? new()
            }).ToList();
        return new UserAccessDto
        {
            IsAdmin = isAdmin,
            ResortIds = isAdmin ? new() : await _repository.GetResortIdsAsync(userId),
            Permissions = perms
        };
    }

    public async Task SetProjectPermissionAsync(UserProjectPermissionDto dto, long? actorId)
    {
        if (actorId.HasValue) await EnsureAdminActorAsync(actorId.Value);
        await _repository.SetProjectPermissionAsync(ToPermission(dto.UserId, dto));
        await _audit.LogAsync(actorId, "Permission", "ProjectPermission", dto.ProjectId,
            $"User {dto.UserId} module {dto.Module}");
    }

    public async Task ReplaceAccessAsync(long userId, ReplaceUserAccessRequest request, long actorId)
    {
        await EnsureAdminActorAsync(actorId);
        var user = await _repository.GetByIdAsync(userId) ?? throw new InvalidOperationException("User not found");
        var roleIds = await RoleIdsForAdminFlagAsync(request.IsAdmin);
        await _repository.UpdateAsync(user, roleIds);
        await ApplyPermissionsAsync(userId, request.IsAdmin, request.Permissions);
        await _repository.ReplaceResortAccessAsync(userId, request.IsAdmin ? new List<long>() : request.ResortIds ?? new());
        await _audit.LogAsync(actorId, "Permission", "User", userId, request.IsAdmin ? "Admin" : "User-based matrix");
    }

    private async Task ApplyPermissionsAsync(long userId, bool isAdmin, List<UserProjectPermissionDto>? permissions)
    {
        if (isAdmin)
        {
            await _repository.ReplaceProjectPermissionsAsync(userId, Array.Empty<ProjectPermission>());
            return;
        }

        var rows = (permissions ?? new())
            .Where(HasAnyRight)
            .Where(p => p.ResortId.HasValue || PermissionService.IsGlobalModule(p.Module) || (p.ProjectId.HasValue && p.ProjectId.Value > 0))
            .Select(p => ToPermission(userId, p))
            .ToList();
        await _repository.ReplaceProjectPermissionsAsync(userId, rows);

        var keepProjects = rows.Where(r => r.ProjectId.HasValue).Select(r => r.ProjectId!.Value).Distinct().ToList();
        foreach (var projectId in keepProjects)
            await _repository.AssignToProjectAsync(userId, projectId, "Member");
        await _repository.RemoveFromProjectsExceptAsync(userId, keepProjects);
    }

    private async Task<List<long>> RoleIdsForAdminFlagAsync(bool isAdmin)
    {
        if (!isAdmin) return new();
        var roles = await _repository.GetRolesAsync();
        var admin = roles.FirstOrDefault(r => r.Name == "Admin")
            ?? throw new InvalidOperationException("Admin role is missing.");
        return new List<long> { admin.Id };
    }

    private static bool HasAnyRight(UserProjectPermissionDto dto) =>
        dto.CanView || dto.CanEdit || dto.CanUpdate || dto.CanDelete;

    private static ProjectPermission ToPermission(long userId, UserProjectPermissionDto dto)
    {
        var write = dto.CanEdit || dto.CanUpdate || dto.CanDelete;
        var resortScoped = dto.ResortId.HasValue && !PermissionService.IsGlobalModule(dto.Module);
        var global = PermissionService.IsGlobalModule(dto.Module);
        return new ProjectPermission
        {
            UserId = userId,
            ProjectId = global || resortScoped ? null : dto.ProjectId,
            ResortId = resortScoped ? dto.ResortId : null,
            Module = dto.Module,
            CanView = dto.CanView || write,
            CanEdit = dto.CanEdit,
            CanUpdate = dto.CanUpdate,
            CanDelete = dto.CanDelete,
            FieldPermissionsJson = dto.FieldPermissions.Count == 0 ? null : System.Text.Json.JsonSerializer.Serialize(dto.FieldPermissions)
        };
    }

    private async Task EnsureAdminActorAsync(long actorId)
    {
        if (!await _permissions.IsAdminAsync(actorId))
            throw new UnauthorizedAccessException("Only Admin can manage users and access rights.");
    }

    private static UserResponseDto Map(User user) => new()
    {
        Id = user.Id,
        Email = user.Email,
        FullName = user.FullName,
        Phone = user.Phone,
        ProfileImageUrl = user.ProfileImageUrl,
        IsActive = user.IsActive,
        IsInternal = user.IsInternal,
        IsAdmin = user.UserRoles.Any(r => r.Role.Name == "Admin"),
        Roles = user.UserRoles.Select(r => r.Role.Name).ToList()
    };
}
