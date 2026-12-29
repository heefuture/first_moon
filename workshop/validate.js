(function (factory) {
    var validateRecipe = factory();
    if (typeof module === 'object' && module && module.exports) module.exports = validateRecipe;
    if (typeof window !== 'undefined') window.validateRecipe = validateRecipe;
})(function () {
    'use strict';

    var BASE_TEXT = { title: '菜谱标题', method: '烹饪方法', scope: '适用范围', editor: '编辑人', artKey: '图案键' };
    var FOOD_TEXT = {
        name: '食材名称', foodId: '食材编号', state: '状态', spec: '规格', retention: '保存方式',
        compositionRef: '成分引用', rightsRef: '权利引用', allergen: '过敏原'
    };
    var PROOF_TEXT = {
        sourceRef: '来源引用', textRights: '文本授权', imageRights: '图片授权', testCookRef: '试做记录引用',
        cook: '厨师', calculator: '核算人', calculationRef: '计算记录引用', allergenRef: '过敏原引用',
        calcMethod: '计算方法'
    };
    var COURSES = ['staple', 'meat', 'veg', 'soup', 'breakfast', 'snack'];

    function isText(value) { return typeof value === 'string' && value.trim().length > 0; }
    function isPositiveNumber(value) { return typeof value === 'number' && Number.isFinite(value) && value > 0; }
    function isInteger(value, min) { return typeof value === 'number' && Number.isInteger(value) && value >= min; }

    function isDateString(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
        var year = Number(value.slice(0, 4));
        var month = Number(value.slice(5, 7));
        var day = Number(value.slice(8, 10));
        var leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
        var days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
    }

    function validateRecipe(r, today) {
        var todos = [];
        var recipe = r !== null && typeof r === 'object' ? r : {};
        var add = function (tab, message) { todos.push({ tab: tab, message: message }); };
        var i;
        Object.keys(BASE_TEXT).forEach(function (key) {
            if (!isText(recipe[key])) add('base', BASE_TEXT[key] + '(' + key + ')必须为非空字符串');
        });
        var course = recipe.course;
        if (COURSES.indexOf(course) === -1) {
            add('base', '品类(course)必须为 staple、meat、veg、soup、breakfast 或 snack 之一');
        }
        var slots = recipe.slots;
        if (!Array.isArray(slots) || slots.length === 0) {
            add('base', '餐段(slots)必须为非空数组');
        } else {
            var allowed = course === 'breakfast' ? ['breakfast'] : course === 'snack' ? ['snack'] : ['lunch', 'dinner'];
            var allowedText = course === 'breakfast' ? 'breakfast' : course === 'snack' ? 'snack' : 'lunch 或 dinner';
            var badSlot = false, duplicateSlot = false, seen = new Set();
            for (i = 0; i < slots.length; i++) {
                if (allowed.indexOf(slots[i]) === -1) badSlot = true;
                if (seen.has(slots[i])) duplicateSlot = true;
                seen.add(slots[i]);
            }
            if (badSlot) add('base', '餐段(slots)只能为 ' + allowedText);
            if (duplicateSlot) add('base', '餐段(slots)不能重复');
        }
        var steps = recipe.steps;
        if (!Array.isArray(steps) || steps.length === 0) {
            add('base', '步骤(steps)必须为非空数组');
        } else {
            for (i = 0; i < steps.length; i++) {
                if (!isText(steps[i])) add('base', '步骤(steps)第 ' + (i + 1) + ' 步必须为非空字符串');
            }
        }
        var ingredients = recipe.ingredients;
        if (!Array.isArray(ingredients) || ingredients.length === 0) {
            add('foods', '食材(ingredients)必须为非空数组');
        } else {
            for (i = 0; i < ingredients.length; i++) {
                var row = ingredients[i] !== null && typeof ingredients[i] === 'object' ? ingredients[i] : {};
                var prefix = '第 ' + (i + 1) + ' 行：';
                if (!isPositiveNumber(row.edibleG)) add('foods', prefix + '可食部重量(edibleG)必须为正的有限数字');
                Object.keys(FOOD_TEXT).forEach(function (key) {
                    if (!isText(row[key])) add('foods', prefix + FOOD_TEXT[key] + '(' + key + ')必须为非空字符串');
                });
                if (!isInteger(row.foodVersion, 1)) add('foods', prefix + '食材版本(foodVersion)必须为正整数');
            }
        }
        Object.keys(PROOF_TEXT).forEach(function (key) {
            if (!isText(recipe[key])) add('proof', PROOF_TEXT[key] + '(' + key + ')必须为非空字符串');
        });
        var licenseUntil = recipe.licenseUntil;
        var todayText = typeof today === 'string' ? today : '';
        if (licenseUntil !== 'permanent' && !(isDateString(licenseUntil) && licenseUntil > todayText)) {
            add('proof', '许可截止日期(licenseUntil)必须为 permanent 或晚于今天的合法日期(YYYY-MM-DD)');
        }
        if (!isPositiveNumber(recipe.measuredYieldG)) {
            add('proof', '成品重量(measuredYieldG)必须为正的有限数字');
        }
        if (!isInteger(recipe.servings, 1)) {
            add('proof', '份数(servings)必须为正整数');
        }
        var prepValid = isInteger(recipe.prepMinutes, 0);
        var cookValid = isInteger(recipe.cookMinutes, 0);
        if (!prepValid) add('proof', '备餐时间(prepMinutes)必须为非负整数');
        if (!cookValid) add('proof', '烹饪时间(cookMinutes)必须为非负整数');
        if (prepValid && cookValid && recipe.prepMinutes + recipe.cookMinutes <= 0) {
            add('proof', '备餐时间(prepMinutes)与烹饪时间(cookMinutes)合计必须大于 0');
        }
        return todos;
    }

    return validateRecipe;
});
